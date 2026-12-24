#!/usr/bin/env node
// 原生 APK 的应用内更新工具，由 TavernService 用 libnode.so 调用（主机上也能跑，便于测试）。
//   fingerprint <src>                         打印依赖指纹
//   runtime-fingerprint <src>                 打印 DSH 运行时指纹
//   agy-deps-fingerprint <dir>                打印 dsh-agy-link 依赖指纹
//   check    --root <t> [--apk-version-code N] [--with-agy] 对比运行清单、dsh-agy-link 清单与 APK 发布信息，打印 RESULT {...}
//   stage    --root <t> [--with-agy]          下载新源码到 <t>/src.next 和/或新插件到 <t>/agy-link.next
//   swap     --root <t> [--copy-modules] [--copy-agy-modules] （服务已停）切换新目录，旧的留作 *.prev
//   backup   --root <t> [--modules]           （服务已停）备份 profile 配置；--modules 连 node_modules 一起备份
//   install  --root <t> [--source] [--agy] [--agy-deps] （服务已停）补装变化的依赖并刷新配置
//   commit   --root <t>                       更新成功：删掉备份和 pnpm 临时 store
//   rollback --root <t>                       更新失败：换回 *.prev 与备份的 profile
//   runtime-list           --root <t>                          列出本地已安装的 DSH 运行时槽位与兼容性
//   runtime-check-compat   --root <t> --version <ver>          检查指定 DSH 版本是否与当前源码和 Node 兼容
//   runtime-switch-prepare --root <t> --id <id>                （服务已停）备份并切换软链接与 profile-slot
//   runtime-commit         --root <t>                          运行时切换成功：清理备份并刷新槽位状态
//   runtime-rollback       --root <t>                          运行时切换失败：原样恢复上一运行时与 profile
//   runtime-remove         --root <t> --id <id>                删除未激活的本地 DSH 运行时槽位
//   runtime-reconcile      --root <t> --bundled <id>           覆盖安装新版 APK 后校对并保留兼容的用户运行时
// 只有 DSH 运行时（config/cli-runtime）变了才需要换 APK；其余依赖变化由 APK 自带的 pnpm 在手机上补装，
// 已装好的包直接复用，只下载新增或变化的包。
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { patchAgyLinkDir } from './agy-link-patch.mjs'

const require = createRequire(import.meta.url)
// 与本文件放在一起（APK 里是 usr/lib/dsh-android/）；仓库内直跑时退回 bin/download.cjs。
const downloader = () => {
  try { return require('./download.cjs') } catch (error) {
    if (error?.code === 'MODULE_NOT_FOUND') return require('../../../bin/download.cjs')
    throw error
  }
}
const HERE = path.dirname(fileURLToPath(import.meta.url))

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'pnpm', 'dsh', 'engines', 'overrides']
const RUNTIME_FILES = ['config/cli-runtime/package.json', 'config/cli-runtime/package-lock.json']
const DEP_FILES = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tavern-plugin/pnpm-lock.yaml', ...RUNTIME_FILES, 'config/dsh-compatibility.json']
// 不在运行清单里、由安装过程生成的内容：换源码时从旧目录带过来。
const PRESERVE = ['.dsh-tavern-local.json', 'node_modules', 'tavern-plugin/node_modules']
const MARKER = '.native-source.json'
const AGY_DIR = 'agy-link'
const AGY_MARKER = '.agy-link-source.json'
const DEFAULT_AGY_REPO = 'bigmalove/dsh-agy-link'
const DEFAULT_AGY_BRANCH = 'main'
const PROFILE = 'home/.dsh-tavern/profiles/tavern'
const LEGACY_AGY_DIR = `${PROFILE}/node_modules/dsh-agy-link`
const AGY_SYMLINK_TARGET = '../../../../../agy-link'
const RUNTIMES_DIR = 'runtimes'
const ACTIVE_RUNTIME_FILE = 'active-runtime.json'
const RUNTIME_META_FILE = '.runtime-meta.json'
const RUNTIME_LINK_REL = 'home/.dsh-tavern/runtime'
const RUNTIME_SWITCH_BACKUP = 'runtime-switch-backup'
// Retained by the profile installer when its writers cannot be proven stopped.
const PROFILE_INSTALLATION_LOCK = 'home/.dsh-tavern/.tavern-install.lock'
const STORAGES_REL = 'home/.dsh-tavern/profile-data/tavern/storages'
const STORAGES_BACKUP_REL = 'home/.dsh-tavern/profile-data/tavern/storages-backups'
const STORAGE_MIGRATION_REL = STORAGES_BACKUP_REL + '/active-dsh-0.4-migration.json'
const PROFILE_SLOT_ITEMS = ['node_modules', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches']
const CONFIG_BACKUPS = ['home/.dsh-tavern/settings.yaml', `${PROFILE}/cordis.patch.yml`, `${PROFILE}/package.json`,
  `${PROFILE}/pnpm-lock.yaml`, `${PROFILE}/pnpm-workspace.yaml`, `${PROFILE}/patches`]
const RUNTIME_SWITCH_PATHS = [...CONFIG_BACKUPS, `${PROFILE}/node_modules`, STORAGES_REL, STORAGE_MIGRATION_REL,
  'src/node_modules', 'src/tavern-plugin/node_modules']

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const exists = file => stat(file).then(() => true, () => false)
const lexists = file => lstat(file).then(() => true, () => false)
const readJson = async file => JSON.parse(await readFile(file, 'utf8'))

async function loadStorageCompatibility(root) {
  const candidates = [
    path.join(HERE, 'storage-compatibility.mjs'),
    ...(root ? [path.join(root, 'src', 'bin', 'storage-compatibility.mjs')] : []),
    path.resolve(HERE, '../../../bin/storage-compatibility.mjs'),
  ]
  for (const candidate of candidates) {
    if (await exists(candidate)) {
      return import(pathToFileURL(candidate).href)
    }
  }
  throw new Error('找不到存储兼容性模块（storage-compatibility.mjs）')
}

function withStorageResultDetails(error, fallbackReason) {
  if (!error || typeof error !== 'object') return error
  if (error.storageVersionMismatch || error.code === 'STORAGE_V3_DOWNGRADE_BLOCKED' || error.code === 'STORAGE_PRE_04_BACKUP_UNAVAILABLE') {
    error.resultDetails = {
      code: error.code || 'STORAGE_V3_DOWNGRADE_BLOCKED',
      reason: fallbackReason || error.code || 'storage-v3-downgrade-blocked',
      storageVersionMismatch: true,
      backupAvailable: Boolean(error.backupAvailable),
      latestBackupDir: error.latestBackupDir || null,
      v3Domains: Array.isArray(error.v3Domains) ? error.v3Domains : [],
      ...(error.targetVersion ? { targetVersion: error.targetVersion } : {}),
    }
  }
  return error
}

async function restorePathAtomically(from, target) {
  await mkdir(path.dirname(target), { recursive: true })
  const oldTmp = `${target}.rollback-old-${process.pid}-${Date.now()}`
  let movedOld = false
  if (await lexists(target)) {
    await rm(oldTmp, { recursive: true, force: true })
    await rename(target, oldTmp)
    movedOld = true
  }
  try {
    await rename(from, target)
  } catch (error) {
    if (movedOld && await lexists(oldTmp) && !await lexists(target)) {
      await rename(oldTmp, target).catch(() => {})
    }
    throw error
  }
  if (movedOld) {
    await rm(oldTmp, { recursive: true, force: true }).catch(() => {})
  }
}

async function depFields(file) {
  try {
    const doc = await readJson(file)
    return JSON.stringify(Object.fromEntries(DEP_FIELDS.filter(key => doc[key] !== undefined).map(key => [key, doc[key]])))
  } catch (error) {
    if (error.code === 'ENOENT') return 'absent'
    throw error
  }
}
async function fileHash(file) {
  try { return sha256(await readFile(file)) } catch (error) { if (error.code === 'ENOENT') return 'absent'; throw error }
}
async function listDir(dir) {
  try { return (await readdir(dir, { withFileTypes: true })) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
}
async function packageDirs(src) {
  return (await listDir(path.join(src, 'tavern-plugin/packages'))).filter(e => e.isDirectory()).map(e => `tavern-plugin/packages/${e.name}`).sort()
}
async function patchFiles(src) {
  return (await listDir(path.join(src, 'patches'))).filter(e => e.isFile()).map(e => `patches/${e.name}`).sort()
}

/** 依赖指纹：锁文件、各 package.json 的依赖字段、补丁、DSH 版本约束。变了就要在手机上补装依赖。 */
export async function fingerprint(src) {
  const parts = []
  for (const rel of ['package.json', 'tavern-plugin/package.json']) parts.push(`${rel} ${await depFields(path.join(src, rel))}`)
  for (const dir of await packageDirs(src)) parts.push(`${dir}/package.json ${await depFields(path.join(src, dir, 'package.json'))}`)
  for (const rel of [...DEP_FILES, ...await patchFiles(src)]) parts.push(`${rel} ${await fileHash(path.join(src, rel))}`)
  return sha256(parts.join('\n'))
}

/** DSH 运行时指纹：变了只能换 APK（运行时约 680 个包、带 bionic 替身，不在手机上重装）。 */
export async function runtimeFingerprint(src) {
  const parts = []
  for (const rel of RUNTIME_FILES) parts.push(`${rel} ${await fileHash(path.join(src, rel))}`)
  return sha256(parts.join('\n'))
}

/** dsh-agy-link 运行时依赖指纹：只看 dependencies（例如 qrcode），变了才需要补装。 */
export async function agyDepsFingerprint(dirOrDeps) {
  let deps = dirOrDeps
  if (typeof dirOrDeps === 'string') {
    try {
      const pkg = await readJson(path.join(dirOrDeps, 'package.json'))
      deps = pkg?.dependencies || {}
    } catch (error) {
      if (error?.code === 'ENOENT') deps = {}
      else throw error
    }
  }
  const normalized = Object.entries(deps && typeof deps === 'object' ? deps : {})
    .sort(([a], [b]) => a.localeCompare(b))
  return sha256(JSON.stringify(normalized))
}

async function preservePaths(src) {
  return [...PRESERVE, ...(await packageDirs(src)).map(dir => `${dir}/node_modules`)]
}

function options(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
    else out._.push(argv[i])
  }
  return out
}
const status = message => console.log(`DSH_STATUS ${message}`)
const result = value => console.log(`RESULT ${JSON.stringify(value)}`)

export function endpoints(current) {
  const branch = current.branch || 'main'
  const customCdn = process.env.DSH_TAVERN_CDN_METADATA_URL || ''
  const customGithub = process.env.DSH_TAVERN_GITHUB_METADATA_URL || ''
  return {
    // 主源直接读分发分支 runtime-archive-<branch> 的 GitHub raw 清单：与 runtime.zip 同批原子发布，
    // 不受源码分支清单回写竞态或 jsDelivr 分支别名缓存滞后的影响；失败时再回退到 jsDelivr。
    // 若调用方只显式覆盖了 CDN 清单（本地冒烟测试），则只用该地址。
    githubMetadataUrl: customGithub || (customCdn ? '' : `https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-${branch}/dsh-tavern-runtime.json`),
    metadataUrl: customCdn || `https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-${branch}/dsh-tavern-runtime.json`,
    rootUrl: (process.env.DSH_TAVERN_CDN_ROOT_URL || 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern').replace(/\/+$/, ''),
    exact: Boolean(customCdn),
    // 原生版安装包随酒馆版本一起发布：资产放在仓库「最新 Release」（如 v3.4）里。
    apkFeed: process.env.DSH_NATIVE_APK_FEED || 'https://github.com/flizzywine/dsh-tavern/releases/latest/download/dsh-tavern-native.json',
  }
}

export function agyEndpoints(current = {}) {
  const repo = process.env.DSH_AGY_LINK_REPO || current?.repo || DEFAULT_AGY_REPO
  const branch = process.env.DSH_AGY_LINK_BRANCH || current?.branch || DEFAULT_AGY_BRANCH
  const customCdn = process.env.DSH_AGY_LINK_CDN_MANIFEST_URL || ''
  const customGithub = process.env.DSH_AGY_LINK_MANIFEST_URL || ''
  const customArchive = process.env.DSH_AGY_LINK_ARCHIVE_URL || ''
  return {
    repo,
    branch,
    githubManifestUrl: customGithub || (customCdn ? '' : `https://raw.githubusercontent.com/${repo}/runtime-archive-${branch}/dsh-agy-link-manifest.json`),
    cdnManifestUrl: customCdn || `https://cdn.jsdelivr.net/gh/${repo}@runtime-archive-${branch}/dsh-agy-link-manifest.json`,
    archiveUrl: customArchive,
    archiveUrls(archive) {
      if (customArchive) return [customArchive]
      const ref = archive?.commit || `runtime-archive-${branch}`
      const file = archive?.path || 'dsh-agy-link.tgz'
      return [
        `https://cdn.jsdelivr.net/gh/${repo}@${ref}/${file}`,
        `https://raw.githubusercontent.com/${repo}/${ref}/${file}`,
      ]
    },
  }
}

function validateManifest(manifest) {
  if (!/^[0-9a-f]{40}$/i.test(String(manifest?.revision || ''))) throw new Error('运行清单缺少有效提交号')
  if (!Array.isArray(manifest?.files) || manifest.files.length === 0) throw new Error('运行清单未包含文件列表')
  return manifest
}

function validateAgyManifest(manifest) {
  if (!/^[0-9a-f]{40}$/i.test(String(manifest?.revision || ''))) throw new Error('dsh-agy-link 清单缺少有效提交号')
  if (!String(manifest?.version || '').trim()) throw new Error('dsh-agy-link 清单缺少版本号')
  const seq = Number(manifest?.releaseSequence)
  if (!Number.isSafeInteger(seq) || seq <= 0) throw new Error('dsh-agy-link 清单缺少有效发布序号')
  if (!/^[0-9a-f]{64}$/i.test(String(manifest?.archive?.sha256 || ''))) throw new Error('dsh-agy-link 清单缺少有效压缩包摘要')
  if (!Number.isSafeInteger(Number(manifest?.archive?.size)) || Number(manifest.archive.size) <= 0) {
    throw new Error('dsh-agy-link 清单缺少有效压缩包大小')
  }
  return manifest
}

export async function readLatestManifest(urls, { fetch: request = fetch, readCdnManifest, status: report = status, githubTimeoutMs = 8000, updateSource } = {}) {
  const source = downloader().normalizeUpdateSource?.(updateSource) || 'auto'
  let githubError = null
  if (source !== 'cdn' && urls.githubMetadataUrl) {
    try {
      const response = await request(urls.githubMetadataUrl, {
        cache: 'no-store',
        signal: AbortSignal.timeout(githubTimeoutMs),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const manifest = validateManifest(await response.json())
      return { manifest, checkSource: 'github-manifest' }
    } catch (error) {
      githubError = String(error?.message || error)
      if (source === 'github') {
        throw new Error(`GitHub 直连核实失败（${githubError}）。请检查网络或代理设置，或在更新源中切换为「自动」或「CDN 加速」。`)
      }
    }
  }
  const readCdn = readCdnManifest || (() => downloader().readManifest({
    metadataUrl: urls.metadataUrl, exact: urls.exact, stallMs: 15000, attempts: 2, status: report, updateSource: source === 'cdn' ? 'cdn' : 'auto',
  }))
  try {
    const manifest = validateManifest(await readCdn())
    return { manifest, checkSource: urls.githubMetadataUrl ? 'jsdelivr' : 'custom', ...(githubError ? { githubError } : {}) }
  } catch (cdnError) {
    const cdnMessage = downloader().describeFailure?.(cdnError) || String(cdnError?.message || cdnError)
    if (githubError) throw new Error(`GitHub 核实失败（${githubError}）；备用清单检查失败（${cdnMessage}）`)
    throw cdnError
  }
}

export async function readLatestAgyManifest(urls, { fetch: request = fetch, githubTimeoutMs = 8000, cdnTimeoutMs = 15000 } = {}) {
  let githubError = null
  if (urls.githubManifestUrl) {
    try {
      const response = await request(urls.githubManifestUrl, {
        cache: 'no-store',
        signal: AbortSignal.timeout(githubTimeoutMs),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const manifest = validateAgyManifest(await response.json())
      return { manifest, checkSource: 'github-manifest' }
    } catch (error) {
      githubError = String(error?.message || error)
    }
  }
  try {
    const response = await request(urls.cdnManifestUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(cdnTimeoutMs),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const manifest = validateAgyManifest(await response.json())
    return { manifest, checkSource: urls.githubManifestUrl ? 'jsdelivr' : 'custom', ...(githubError ? { githubError } : {}) }
  } catch (cdnError) {
    const cdnMessage = String(cdnError?.message || cdnError)
    if (githubError) throw new Error(`dsh-agy-link GitHub 核实失败（${githubError}）；备用清单失败（${cdnMessage}）`)
    throw new Error(`dsh-agy-link 清单检查失败（${cdnMessage}）`)
  }
}

/** 纯 Node 解压 .tar.gz（无外部 tar 依赖，校验路径防止穿越，自动剥离顶层 package/）。 */
export async function extractTarGz(gzBuffer, destDir) {
  const tar = gunzipSync(gzBuffer)
  const rootAbs = path.resolve(destDir)
  await mkdir(rootAbs, { recursive: true })
  const parseOctal = (buf, start, len) => {
    const raw = buf.subarray(start, start + len).toString('utf8').replace(/\0.*$/, '').trim()
    return raw ? parseInt(raw, 8) : 0
  }
  const parseStr = (buf, start, len) => buf.subarray(start, start + len).toString('utf8').replace(/\0.*$/, '')
  let offset = 0
  let nextLongName = null
  let nextPaxPath = null
  let nextPaxSize = null
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    offset += 512
    if (header.every(b => b === 0)) break
    const nameField = parseStr(header, 0, 100)
    const mode = parseOctal(header, 100, 8)
    let size = parseOctal(header, 124, 12)
    const typeflag = String.fromCharCode(header[156] || 48)
    const prefix = parseStr(header, 345, 155)
    if (nextPaxSize !== null) {
      size = nextPaxSize
      nextPaxSize = null
    }
    const dataEnd = offset + size
    const data = tar.subarray(offset, dataEnd)
    offset += Math.ceil(size / 512) * 512

    if (typeflag === 'L') {
      nextLongName = data.toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (typeflag === 'x' || typeflag === 'g') {
      const text = data.toString('utf8')
      for (const line of text.split('\n')) {
        const sp = line.indexOf(' ')
        if (sp === -1) continue
        const kv = line.slice(sp + 1)
        const eq = kv.indexOf('=')
        if (eq === -1) continue
        const key = kv.slice(0, eq)
        const val = kv.slice(eq + 1)
        if (typeflag === 'x' && key === 'path') nextPaxPath = val
        if (typeflag === 'x' && key === 'size') {
          const parsed = Number(val)
          if (Number.isSafeInteger(parsed) && parsed >= 0) nextPaxSize = parsed
        }
      }
      continue
    }

    let entryPath = nextPaxPath || nextLongName || (prefix ? `${prefix}/${nameField}` : nameField)
    nextLongName = null
    nextPaxPath = null
    entryPath = entryPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^package\/?/, '').replace(/^\/+/, '')
    if (!entryPath) continue

    const target = path.resolve(rootAbs, entryPath)
    if (target !== rootAbs && !target.startsWith(rootAbs + path.sep)) {
      throw new Error(`压缩包包含非法路径：${entryPath}`)
    }
    if (typeflag === '5') {
      await mkdir(target, { recursive: true })
    } else if (typeflag === '0' || typeflag === '\0') {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, data)
      if ((mode & 0o111) !== 0) await chmod(target, 0o755).catch(() => {})
    }
  }
}

async function downloadAgyArchive(urls, archive, { fetch: request = fetch, timeoutMs = 60000 } = {}) {
  const candidates = urls.archiveUrls(archive)
  const expectedSha = String(archive.sha256 || '').toLowerCase()
  const expectedSize = Number(archive.size)
  const errors = []
  for (const url of candidates) {
    try {
      status(`正在下载 dsh-agy-link（${(expectedSize / 1048576).toFixed(1)} MB）`)
      const response = await request(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      if (expectedSize > 0 && buffer.length !== expectedSize) {
        throw new Error(`大小不符（期望 ${expectedSize}，实际 ${buffer.length}）`)
      }
      const actualSha = sha256(buffer)
      if (expectedSha && actualSha !== expectedSha) {
        throw new Error(`SHA-256 校验失败（期望 ${expectedSha.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`)
      }
      return buffer
    } catch (error) {
      errors.push(`${url}: ${error?.message || error}`)
    }
  }
  throw new Error(`dsh-agy-link 下载失败：${errors.join('；')}`)
}

async function currentSource(root) {
  const marker = path.join(root, 'src', MARKER)
  if (!await exists(marker)) throw new Error('当前源码没有版本记录（src/' + MARKER + '），无法判断是否需要更新')
  const current = await readJson(marker)
  // 旧版安装包写的记录没有运行时指纹：按当前源码现算。
  if (!current.runtimeFingerprint) current.runtimeFingerprint = await runtimeFingerprint(path.join(root, 'src'))
  return current
}

export async function currentAgySource(root) {
  const agyDir = path.join(root, AGY_DIR)
  const marker = path.join(agyDir, AGY_MARKER)
  if (await exists(marker)) {
    const current = await readJson(marker)
    if (!current.depsFingerprint) current.depsFingerprint = await agyDepsFingerprint(agyDir)
    if (!current.repo) current.repo = DEFAULT_AGY_REPO
    if (!current.branch) current.branch = DEFAULT_AGY_BRANCH
    return current
  }
  // 兼容旧版 WITH_AGY=1 APK：当时直接把 dsh-agy-link 放在 profiles/tavern/node_modules/dsh-agy-link。
  const legacyDir = path.join(root, LEGACY_AGY_DIR)
  if (await exists(path.join(legacyDir, 'package.json'))) {
    const pkg = await readJson(path.join(legacyDir, 'package.json'))
    return {
      repo: DEFAULT_AGY_REPO,
      branch: DEFAULT_AGY_BRANCH,
      revision: '',
      sequence: 0,
      version: String(pkg?.version || '0.0.0'),
      depsFingerprint: await agyDepsFingerprint(legacyDir),
      from: 'apk',
      legacy: true,
    }
  }
  return null
}

async function shouldCheckAgy(root, opts) {
  if (opts['with-agy']) return true
  return exists(path.join(root, AGY_DIR, AGY_MARKER))
}

function isAgyUpdateAvailable(current, latest) {
  const curSeq = Number(current?.sequence) || 0
  const latestSeq = Number(latest?.releaseSequence) || 0
  return latestSeq > curSeq && String(latest?.revision || '') !== String(current?.revision || '')
}

async function agyDepsMissing(agyDir) {
  let pkg
  try { pkg = await readJson(path.join(agyDir, 'package.json')) } catch { return false }
  const deps = pkg?.dependencies || {}
  for (const name of Object.keys(deps)) {
    if (!await exists(path.join(agyDir, 'node_modules', name, 'package.json'))) return true
  }
  return false
}

async function apkRelease(feed, currentCode) {
  const response = await fetch(feed, { signal: AbortSignal.timeout(15000), redirect: 'follow', headers: { accept: 'application/json' } })
  if (response.status === 404) return { available: false, note: '还没有发布原生版安装包' }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const info = await response.json()
  for (const key of ['versionCode', 'versionName', 'url', 'sha256', 'size']) if (info[key] === undefined) throw new Error(`发布信息缺少 ${key}`)
  return { available: Number(info.versionCode) > Number(currentCode || 0), ...info, url: new URL(info.url, response.url || feed).href }
}

async function checkAgyLink(root) {
  const current = await currentAgySource(root) || {
    repo: DEFAULT_AGY_REPO,
    branch: DEFAULT_AGY_BRANCH,
    revision: '',
    sequence: 0,
    version: '',
    depsFingerprint: await agyDepsFingerprint({}),
    from: 'absent',
  }
  const urls = agyEndpoints(current)
  const out = { status: 'up-to-date', current, repo: urls.repo, branch: urls.branch }
  try {
    const { manifest, checkSource } = await readLatestAgyManifest(urls)
    out.checkSource = checkSource
    out.latest = {
      revision: manifest.revision,
      sequence: Number(manifest.releaseSequence) || 0,
      version: manifest.version,
      size: Number(manifest.archive?.size) || 0,
    }
    if (isAgyUpdateAvailable(current, manifest)) {
      out.status = 'available'
      const nextDepsFp = await agyDepsFingerprint(manifest.dependencies || {})
      out.deps = nextDepsFp !== current.depsFingerprint
    }
    if (checkSource === 'jsdelivr') {
      out.checkWarning = out.status === 'up-to-date'
        ? 'dsh-agy-link GitHub 核实不可用；备用清单可能有缓存延迟。'
        : 'dsh-agy-link GitHub 核实不可用；已通过备用清单发现较新构建。'
    }
  } catch (error) {
    out.status = 'error'
    out.error = String(error?.message || error)
  }
  return out
}

async function check(root, opts) {
  const current = await currentSource(root)
  const urls = endpoints(current)
  const out = { current, source: 'up-to-date' }
  try {
    const updateSource = downloader().normalizeUpdateSource?.(opts.source) || 'auto'
    const { manifest, checkSource } = await readLatestManifest(urls, { status, updateSource })
    out.checkSource = checkSource
    out.latest = { revision: manifest.revision, sequence: Number(manifest.releaseSequence) || 0, version: manifest.version }
    if (out.latest.sequence > (Number(current.sequence) || 0) && manifest.revision !== current.revision) {
      // 预判：锁文件和补丁在清单里有摘要；package.json 的依赖字段要等下载后（stage）才能最终判定。
      const listed = new Map(manifest.files.map(file => [file.path, String(file.sha256).toLowerCase()]))
      const local = path.join(root, 'src')
      const patchPaths = new Set([...await patchFiles(local), ...[...listed.keys()].filter(p => p.startsWith('patches/'))])
      const changed = []
      for (const rel of [...DEP_FILES, ...patchPaths]) {
        if ((listed.get(rel) || 'absent') !== await fileHash(path.join(local, rel))) changed.push(rel)
      }
      out.source = changed.some(rel => RUNTIME_FILES.includes(rel)) ? 'needs-apk' : 'available'
      out.deps = changed.length > 0
      if (changed.length) out.depsChanged = changed
      else {
        // package.json 的依赖字段要下载后才能比；文件变了（也可能只是版本号）先标成「可能」。
        const manifests = ['package.json', 'tavern-plugin/package.json', ...(await packageDirs(local)).map(dir => `${dir}/package.json`),
          ...[...listed.keys()].filter(p => /^tavern-plugin\/packages\/[^/]+\/package\.json$/.test(p))]
        const touched = []
        for (const rel of new Set(manifests)) if ((listed.get(rel) || 'absent') !== await fileHash(path.join(local, rel))) touched.push(rel)
        if (touched.length) { out.deps = 'maybe'; out.depsChanged = touched }
      }
    }
    if (checkSource === 'jsdelivr') {
      out.checkWarning = out.source === 'up-to-date'
        ? 'GitHub 核实不可用；备用清单未显示更新构建，CDN 可能有数小时缓存延迟。'
        : 'GitHub 核实不可用；已通过备用清单发现较新构建。'
    }
  } catch (error) {
    out.source = 'error'
    out.sourceError = downloader().describeFailure?.(error) || String(error.message || error)
  }
  if (await shouldCheckAgy(root, opts)) {
    out.agyLink = await checkAgyLink(root)
  }
  try {
    out.apk = await apkRelease(urls.apkFeed, opts['apk-version-code'])
  } catch (error) {
    out.apk = { available: false, error: String(error.message || error) }
  }
  result(out)
}

async function stageAgyLink(root) {
  const current = await currentAgySource(root) || {
    repo: DEFAULT_AGY_REPO,
    branch: DEFAULT_AGY_BRANCH,
    revision: '',
    sequence: 0,
    version: '',
    depsFingerprint: await agyDepsFingerprint({}),
    from: 'absent',
  }
  const urls = agyEndpoints(current)
  const { manifest } = await readLatestAgyManifest(urls)
  const sequence = Number(manifest.releaseSequence) || 0
  if (!isAgyUpdateAvailable(current, manifest)) {
    return { staged: false, latest: { revision: manifest.revision, sequence, version: manifest.version } }
  }
  const agyNext = path.join(root, `${AGY_DIR}.next`)
  await rm(agyNext, { recursive: true, force: true })
  await mkdir(agyNext, { recursive: true })
  const archiveBuf = await downloadAgyArchive(urls, manifest.archive)
  status('正在解压并适配 dsh-agy-link')
  await extractTarGz(archiveBuf, agyNext)
  if (!await exists(path.join(agyNext, 'package.json')) || !await exists(path.join(agyNext, 'dist', 'index.js'))) {
    await rm(agyNext, { recursive: true, force: true })
    throw new Error('dsh-agy-link 压缩包缺少 package.json 或 dist/index.js')
  }
  await patchAgyLinkDir(agyNext)
  const nextDepsFp = await agyDepsFingerprint(agyNext)
  const agyCurrentDir = path.join(root, AGY_DIR)
  const hasReusableModules = await exists(path.join(agyCurrentDir, 'node_modules'))
  const agyDeps = nextDepsFp !== current.depsFingerprint || !hasReusableModules
  await writeFile(path.join(agyNext, AGY_MARKER), `${JSON.stringify({
    repo: urls.repo,
    branch: urls.branch,
    revision: manifest.revision,
    sequence,
    version: manifest.version,
    depsFingerprint: nextDepsFp,
    from: 'hot-update',
    previous: current.revision,
    updatedAt: new Date().toISOString(),
  }, null, 2)}\n`)
  return {
    staged: true,
    deps: agyDeps,
    latest: { revision: manifest.revision, sequence, version: manifest.version },
  }
}

async function stage(root, opts = {}) {
  const current = await currentSource(root)
  const urls = endpoints(current)
  const src = path.join(root, 'src')
  const next = path.join(root, 'src.next')
  let sourceStaged = false
  let sourceDeps = false
  let sourceLatest = null
  let sourceNeedsApk = false
  let sourceNeedsApkReason = ''
  let sourceError = null

  try {
    const updateSource = downloader().normalizeUpdateSource?.(opts.source) || 'auto'
    const { manifest: latest } = await readLatestManifest(urls, { status, updateSource })
    const sequence = Number(latest.releaseSequence) || 0
    sourceLatest = { revision: latest.revision, sequence, version: latest.version }
    if (sequence > (Number(current.sequence) || 0) && latest.revision !== current.revision) {
      await rm(next, { recursive: true, force: true })
      await mkdir(next, { recursive: true })
      const manifest = await downloader().downloadRuntime({
        manifest: latest, metadataUrl: urls.metadataUrl, rootUrl: urls.rootUrl, destination: next, installed: src,
        exactManifest: urls.exact, mode: 'auto', stallMs: 30000, budgetMs: 600000, status, updateSource,
      })
      const runtimePrint = await runtimeFingerprint(next)
      let runtimeAlreadyMatches = false
      if (runtimePrint !== current.runtimeFingerprint) {
        try {
          const nextCliPkg = await readJson(path.join(next, 'config', 'cli-runtime', 'package.json'))
          const wantVer = String(nextCliPkg?.dependencies?.['@deepseek-ai/dsh'] || '').trim()
          const activeVer = await readRuntimeVersionFromDir(path.join(root, RUNTIME_LINK_REL))
          if (wantVer && activeVer && wantVer === activeVer) runtimeAlreadyMatches = true
        } catch {}
      }
      if (runtimePrint !== current.runtimeFingerprint && !runtimeAlreadyMatches) {
        await rm(next, { recursive: true, force: true })
        sourceNeedsApk = true
        sourceNeedsApkReason = '新版本更换了 DSH 运行时，需要安装新版安装包（或在「高级 → DSH 运行环境」先切换到对应运行时）'
      } else {
        const print = await fingerprint(next)
        sourceDeps = print !== current.fingerprint
        await writeFile(path.join(next, MARKER), `${JSON.stringify({
          revision: manifest.revision, sequence, version: manifest.version,
          fingerprint: print, runtimeFingerprint: runtimePrint, branch: current.branch || 'main', from: 'hot-update',
          previous: current.revision, depsUpdated: sourceDeps, updatedAt: new Date().toISOString(),
        }, null, 2)}\n`)
        sourceStaged = true
        sourceLatest = { revision: manifest.revision, sequence, version: manifest.version }
      }
    }
  } catch (error) {
    sourceError = error
  }

  let agyStaged = false
  let agyDeps = false
  let agyLatest = null
  let agyError = null
  if (await shouldCheckAgy(root, opts)) {
    try {
      const agyRes = await stageAgyLink(root)
      agyStaged = agyRes.staged
      agyDeps = Boolean(agyRes.deps)
      agyLatest = agyRes.latest
    } catch (error) {
      agyError = error
    }
  }

  if (!sourceStaged && !agyStaged) {
    if (sourceError) throw sourceError
    if (agyError) throw agyError
    if (sourceNeedsApk) return result({ kind: 'needs-apk', reason: sourceNeedsApkReason })
    return result({ kind: 'up-to-date', latest: sourceLatest, ...(agyLatest ? { agyLatest } : {}) })
  }

  result({
    kind: 'staged',
    sourceStaged,
    agyStaged,
    deps: sourceDeps,
    agyDeps,
    latest: sourceLatest,
    ...(agyLatest ? { agyLatest } : {}),
    ...(sourceNeedsApk ? { sourceNeedsApk: true, sourceNeedsApkReason } : {}),
    ...(sourceError ? { sourceWarning: String(sourceError?.message || sourceError) } : {}),
    ...(agyError ? { agyWarning: String(agyError?.message || agyError) } : {}),
  })
}

/** 复制目录：优先用系统的 cp -a（大量小文件时比 fs.cp 快得多），失败再退回 fs.cp。 */
async function copyTree(from, to) {
  await rm(to, { recursive: true, force: true })
  await mkdir(path.dirname(to), { recursive: true })
  const r = spawnSync('cp', ['-a', from, to], { windowsHide: true, stdio: 'ignore' })
  if (r.status === 0) return
  await rm(to, { recursive: true, force: true })
  await cp(from, to, { recursive: true, verbatimSymlinks: true })
}

async function carryPreserved(from, to, copy) {
  for (const rel of await preservePaths(from)) {
    const source = path.join(from, rel), target = path.join(to, rel)
    if (!await exists(source) || await exists(target)) continue
    await mkdir(path.dirname(target), { recursive: true })
    if (copy && rel.endsWith('node_modules')) await copyTree(source, target)
    else if (copy) await cp(source, target, { recursive: true, verbatimSymlinks: true })
    else await rename(source, target)
  }
}

async function wireAgyProfileLink(root, { backupDir = null } = {}) {
  const agyDir = path.join(root, AGY_DIR)
  if (!await exists(path.join(agyDir, 'package.json'))) return
  const profileDir = path.join(root, PROFILE)
  const linkPath = path.join(profileDir, 'node_modules', 'dsh-agy-link')
  await mkdir(path.dirname(linkPath), { recursive: true })

  let needLink = true
  if (await lexists(linkPath)) {
    const info = await lstat(linkPath)
    if (info.isSymbolicLink()) {
      const target = await readlink(linkPath).catch(() => '')
      if (target === AGY_SYMLINK_TARGET) needLink = false
      else await rm(linkPath, { force: true })
    } else {
      // 旧版 APK 的真实目录迁移：如有备份目录则保存一份以支持回滚。
      if (backupDir) {
        const legacyBackup = path.join(backupDir, 'legacy-agy-link')
        await copyTree(linkPath, legacyBackup)
      }
      await rm(linkPath, { recursive: true, force: true })
    }
  }
  if (needLink) {
    await symlink(AGY_SYMLINK_TARGET, linkPath)
  }

  const profilePkgPath = path.join(profileDir, 'package.json')
  if (await exists(profilePkgPath)) {
    const doc = await readJson(profilePkgPath)
    let changed = false
    const linkSpec = 'link:../../../../agy-link'
    doc.dependencies = doc.dependencies || {}
    if (doc.dependencies['dsh-agy-link'] !== linkSpec) {
      doc.dependencies['dsh-agy-link'] = linkSpec
      changed = true
    }
    doc.dsh = doc.dsh || {}
    doc.dsh.profile = doc.dsh.profile || {}
    const bundles = Array.isArray(doc.dsh.profile.bundles) ? doc.dsh.profile.bundles : []
    const agyDisabledByEnv = /^(0|false|no|off)$/i.test(String(process.env.DSH_AGY_ENABLED || '').trim())
    if (agyDisabledByEnv) {
      if (bundles.includes('dsh-agy-link')) {
        doc.dsh.profile.bundles = bundles.filter(name => name !== 'dsh-agy-link')
        changed = true
      }
    } else if (!bundles.includes('dsh-agy-link')) {
      doc.dsh.profile.bundles = [...bundles, 'dsh-agy-link']
      changed = true
    }
    if (Array.isArray(doc.dshTavern?.managedBundles) && doc.dshTavern.managedBundles.includes('dsh-agy-link')) {
      doc.dshTavern.managedBundles = doc.dshTavern.managedBundles.filter(name => name !== 'dsh-agy-link')
      changed = true
    }
    if (changed) {
      await writeFile(profilePkgPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
    }
  }
}

async function swap(root, opts) {
  const src = path.join(root, 'src'), next = path.join(root, 'src.next'), prev = path.join(root, 'src.prev')
  const agy = path.join(root, AGY_DIR), agyNext = path.join(root, `${AGY_DIR}.next`), agyPrev = path.join(root, `${AGY_DIR}.prev`)
  const hasSrcNext = await exists(path.join(next, MARKER))
  const hasAgyNext = await exists(path.join(agyNext, AGY_MARKER))
  if (!hasSrcNext && !hasAgyNext) throw new Error('没有已下载完成的新源码')

  const out = { kind: 'swapped' }
  if (hasSrcNext) {
    // 依赖要变：node_modules 复制一份给新源码，旧源码保持完整，失败时能原样换回。
    await carryPreserved(src, next, Boolean(opts['copy-modules']))
    await rm(prev, { recursive: true, force: true })
    await rename(src, prev)
    await rename(next, src)
    out.source = await readJson(path.join(src, MARKER))
  }
  if (hasAgyNext) {
    const agyModules = path.join(agy, 'node_modules')
    const agyNextModules = path.join(agyNext, 'node_modules')
    const copyAgyModules = Boolean(opts['copy-agy-modules'] || opts['copy-modules'])
    if (await exists(agyModules) && !await exists(agyNextModules)) {
      if (copyAgyModules) await copyTree(agyModules, agyNextModules)
      else await rename(agyModules, agyNextModules)
    }
    await rm(agyPrev, { recursive: true, force: true })
    if (await exists(agy)) {
      await rename(agy, agyPrev)
    } else {
      await mkdir(agyPrev, { recursive: true })
      await writeFile(path.join(agyPrev, '.agy-absent'), '1\n')
    }
    await rename(agyNext, agy)
    out.agySource = await readJson(path.join(agy, AGY_MARKER))
  }
  result(out)
}

async function backup(root, opts) {
  const dir = path.join(root, 'update-backup')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const saved = []
  for (const rel of CONFIG_BACKUPS) {
    const source = path.join(root, rel)
    if (!await exists(source)) continue
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await cp(source, path.join(dir, rel), { recursive: true, verbatimSymlinks: true })
    saved.push(rel)
  }
  if (opts.modules) {
    status('正在备份已装好的依赖')
    await copyTree(path.join(root, PROFILE, 'node_modules'), path.join(dir, PROFILE, 'node_modules'))
    saved.push(`${PROFILE}/node_modules`)
  }
  await writeFile(path.join(dir, 'saved.json'), JSON.stringify(saved))
  result({ kind: 'backed-up', saved })
}

/** 跑一个子进程，输出写进日志；pnpm / 安装器的进度行转成 DSH_STATUS 给启动页显示。 */
function runLogged(label, command, args, { cwd, env, log }) {
  return new Promise((resolve, reject) => {
    log.write(`\n$ ${label}: ${command} ${args.join(' ')}\n`)
    const child = spawn(command, args, { windowsHide: true, cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const tail = []
    const onData = chunk => {
      log.write(chunk)
      for (const line of String(chunk).split(/\r?\n/)) {
        const text = line.replace(/\u001b\[[0-9;]*m/g, '').trim()
        if (!text) continue
        tail.push(text)
        if (tail.length > 30) tail.shift()
        const progress = text.match(/^Progress: resolved (\d+), reused (\d+), downloaded (\d+), added (\d+)/)
        if (progress) status(`${label}：已解析 ${progress[1]}，下载 ${progress[3]} 个包，新增 ${progress[4]}`)
        else if (/^(已|正在|复用|内置|Packages:)/.test(text)) status(`${label}：${text.slice(0, 80)}`)
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`${label}失败（退出码 ${code}）：${tail.slice(-6).join(' / ')}`)))
  })
}

async function install(root, opts = {}) {
  const src = path.join(root, 'src')
  const agy = path.join(root, AGY_DIR)
  const home = path.join(root, 'home', '.dsh-tavern')
  const pnpm = process.env.DSH_ANDROID_PNPM_CLI || path.join(HERE, 'pnpm', 'bin', 'pnpm.cjs')
  const store = path.join(root, 'pnpm-store')
  const logs = path.join(root, '..', 'logs')
  await mkdir(logs, { recursive: true })
  const runSource = opts.source !== undefined ? Boolean(opts.source) : !opts.agy
  const runAgy = Boolean(opts.agy || opts['agy-deps'])
  const needAgyDeps = Boolean(opts['agy-deps']) || (runAgy && await agyDepsMissing(agy))
  // node_modules 是在打包机上装的，.modules.yaml 记着那边的 store 路径；不一致时 pnpm 会清空整个目录重装。
  // 改成本机 store：已装的包按原样复用，只下载新增和变化的包。
  const moduleDirs = [path.join(src, 'node_modules'), path.join(src, 'tavern-plugin', 'node_modules'), path.join(root, PROFILE, 'node_modules')]
  if (opts['runtime-switch'] !== true) {
    moduleDirs.push(path.join(agy, 'node_modules'), ...(await packageDirs(src)).map(dir => path.join(src, dir, 'node_modules')))
  }
  for (const dir of moduleDirs) {
    const file = path.join(dir, '.modules.yaml')
    try {
      const doc = await readJson(file)
      if (doc.storeDir !== path.join(store, 'v11')) await writeFile(file, JSON.stringify({ ...doc, storeDir: path.join(store, 'v11') }, null, 2))
    } catch {}
  }
  // 2) 若激活运行时或指定了 --keep-runtime，则保留当前槽位，不让安装器用 npm ci 覆盖重装。
  const keepRuntime = Boolean(opts['keep-runtime']) || await exists(path.join(root, ACTIVE_RUNTIME_FILE))
  const skipRootDeps = Boolean(opts['skip-root-deps'])
  const offlineRuntimeId = typeof opts['offline-runtime-id'] === 'string' ? opts['offline-runtime-id'] : ''
  if (offlineRuntimeId) {
    const slotRoot = path.join(root, RUNTIMES_DIR, offlineRuntimeId)
    const offStore = path.join(slotRoot, 'offline-store')
    const offCache = path.join(slotRoot, 'offline-cache')
    if (await exists(offStore)) {
      await mkdir(store, { recursive: true })
      await cp(offStore, store, { recursive: true, force: true, verbatimSymlinks: true })
    }
    if (await exists(offCache)) {
      const cacheTarget = path.join(root, 'pnpm-cache')
      await mkdir(cacheTarget, { recursive: true })
      await cp(offCache, cacheTarget, { recursive: true, force: true, verbatimSymlinks: true })
    }
  }
  const log = createWriteStream(path.join(logs, 'update.log'))
  // 与命令行版的 pnpm 设置一致；Android 不能建硬链接，改成复制；不运行第三方安装脚本。
  // 预加载（APK 里与本文件同目录）经 NODE_OPTIONS 传给安装器、pnpm、DSH 版本探测等所有 node 子进程。
  const preload = process.env.DSH_ANDROID_PRELOAD ?? path.join(HERE, 'preload.cjs')
  const nodeOptions = [process.env.NODE_OPTIONS, preload && await exists(preload) ? `--require ${preload}` : ''].filter(Boolean).join(' ')
  const pnpmConfig = { ignore_scripts: 'true', package_import_method: 'copy', store_dir: store, cache_dir: path.join(root, 'pnpm-cache'),
    update_notifier: 'false', confirm_modules_purge: 'false', minimum_release_age: '0',
    // 缓存里有满足版本要求的元数据就不再联网（APK 打包时预置了一份）；缺了才去镜像取。
    prefer_offline: 'true', registry: process.env.DSH_TAVERN_NPM_REGISTRY || 'https://registry.npmmirror.com/' }
  // pnpm 11 只读 pnpm_config_*；npm_config_* 留给 npm（安装器在运行时缺失时会用 npm 装 DSH）。
  const env = { ...process.env,
    ...Object.fromEntries(Object.entries(pnpmConfig).flatMap(([key, value]) => [[`pnpm_config_${key}`, value], [`npm_config_${key}`, value]])),
    DSH_ANDROID_PNPM_CLI: pnpm, NODE_OPTIONS: nodeOptions,
    DSH_TAVERN_CLI_HOME: home, DSH_HOME: home, DSH_TAVERN_RUNTIME_HOST: 'cli', DSH_TAVERN_NO_OPEN: '1', DSH_TAVERN_MOBILE_LAYOUT: '1',
    ...(keepRuntime ? { DSH_TAVERN_KEEP_CLI_RUNTIME: '1' } : {}) }
  if (opts['runtime-switch'] === true) {
    const checked = await runtimeGuard(root, { prepared: true })
    env.DSH_TAVERN_ANDROID_RUNTIME_TRANSACTION = checked.version
  }
  const started = Date.now()
  try {
    if (runAgy) {
      await wireAgyProfileLink(root, { backupDir: path.join(root, 'update-backup') })
    }
    if (needAgyDeps && await exists(path.join(agy, 'package.json'))) {
      status('正在补装 dsh-agy-link 依赖')
      await runLogged('dsh-agy-link 依赖', process.execPath, [pnpm, '--dir', agy, 'install', '--prod', '--no-frozen-lockfile', '--ignore-scripts',
        '--os=android', '--cpu=arm64', '--cpu=x64', '--cpu=wasm32', '--config.minimum-release-age=0', '--reporter=append-only'], { cwd: agy, env, log })
    }
    if (runSource) {
      if (!skipRootDeps) {
        status('正在更新根依赖')
        // 平台参数与打包时一致（stage-payload.sh）：sharp 只装 wasm 版，其余平台预编译一律跳过。
        await runLogged('根依赖', process.execPath, [pnpm, '--dir', src, 'install', '--prod', '--frozen-lockfile', '--ignore-scripts',
          '--os=android', '--cpu=arm64', '--cpu=x64', '--cpu=wasm32', '--config.minimum-release-age=0', '--reporter=append-only'], { cwd: src, env, log })
      }
      status('正在运行酒馆安装器')
      await runLogged('安装器', process.execPath, [path.join(src, 'bin', 'dsh-tavern.mjs'), 'install', '--host', 'cli'], { cwd: src, env, log })
      // 酒馆安装器完成后再确保 agy-link 链接与 bundle 声明完整。
      if (await exists(path.join(agy, AGY_MARKER))) {
        await wireAgyProfileLink(root)
      }
    }
  } finally {
    await new Promise(resolve => log.end(resolve))
  }
  result({ kind: 'installed', ms: Date.now() - started })
}

async function commit(root) {
  for (const dir of ['update-backup', 'src.prev', `${AGY_DIR}.prev`, 'pnpm-store']) {
    await rm(path.join(root, dir), { recursive: true, force: true })
  }
  result({ kind: 'committed' })
}

async function rollback(root) {
  const src = path.join(root, 'src'), prev = path.join(root, 'src.prev'), bad = path.join(root, 'src.bad')
  const agy = path.join(root, AGY_DIR), agyPrev = path.join(root, `${AGY_DIR}.prev`), agyBad = path.join(root, `${AGY_DIR}.bad`)
  const hasSrcPrev = await exists(path.join(prev, MARKER))
  const hasAgyPrev = await exists(agyPrev)
  if (!hasSrcPrev && !hasAgyPrev) throw new Error('没有可回退的上一版源码或插件')

  if (hasSrcPrev) {
    await carryPreserved(src, prev, false)
    await rm(bad, { recursive: true, force: true })
    await rename(src, bad)
    await rename(prev, src)
    await rm(bad, { recursive: true, force: true })
  }
  if (hasAgyPrev) {
    const wasAbsent = await exists(path.join(agyPrev, '.agy-absent'))
    const agyModules = path.join(agy, 'node_modules')
    const agyPrevModules = path.join(agyPrev, 'node_modules')
    if (!wasAbsent && await exists(agyModules) && !await exists(agyPrevModules)) {
      await rename(agyModules, agyPrevModules)
    }
    await rm(agyBad, { recursive: true, force: true })
    if (await exists(agy)) await rename(agy, agyBad)
    if (wasAbsent) {
      await rm(agyPrev, { recursive: true, force: true })
    } else {
      await rename(agyPrev, agy)
    }
    await rm(agyBad, { recursive: true, force: true })
  }

  const dir = path.join(root, 'update-backup')
  const restored = []
  if (await exists(path.join(dir, 'saved.json'))) {
    for (const rel of await readJson(path.join(dir, 'saved.json'))) {
      const target = path.join(root, rel)
      await rm(target, { recursive: true, force: true })
      await rename(path.join(dir, rel), target)
      restored.push(rel)
    }
    const legacyBackup = path.join(dir, 'legacy-agy-link')
    if (await exists(legacyBackup)) {
      const legacyTarget = path.join(root, LEGACY_AGY_DIR)
      await rm(legacyTarget, { recursive: true, force: true })
      await mkdir(path.dirname(legacyTarget), { recursive: true })
      await rename(legacyBackup, legacyTarget)
      restored.push(LEGACY_AGY_DIR)
    }
    await rm(dir, { recursive: true, force: true })
  }
  await rm(path.join(root, 'pnpm-store'), { recursive: true, force: true })
  const out = { kind: 'rolled-back', restored }
  if (await exists(path.join(src, MARKER))) out.source = await readJson(path.join(src, MARKER))
  if (await exists(path.join(agy, AGY_MARKER))) out.agySource = await readJson(path.join(agy, AGY_MARKER))
  result(out)
}

// ---------------------------------------------------------------- 多槽位 DSH 运行时切换

function parseSemver(version) {
  const m = String(version || '').trim().replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
  if (!m) return null
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

export function compareSemver(a, b) {
  const x = parseSemver(a), y = parseSemver(b)
  if (!x || !y) return String(a || '').localeCompare(String(b || ''))
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i]
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q)
    if (pn && qn) return Number(p) - Number(q)
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

function activeNodeRule(dshVersion, policy) {
  let active = { minNodeVersion: policy?.minNodeVersion || '24.9.0' }
  for (const rule of policy?.nodeRequirements || []) {
    if (parseSemver(dshVersion) && parseSemver(rule.fromDshVersion) && compareSemver(dshVersion, rule.fromDshVersion) >= 0) {
      active = rule
    }
  }
  return active
}

function isNodeCompatibleWithRule(nodeVersion, rule) {
  const parsed = parseSemver(nodeVersion)
  if (!parsed) return false
  const core = `${parsed.core[0]}.${parsed.core[1]}.${parsed.core[2]}`
  const ranges = Array.isArray(rule?.allowedRanges) && rule.allowedRanges.length > 0 ? rule.allowedRanges : null
  if (ranges) {
    return ranges.some(r => compareSemver(core, r.min) >= 0 && (!r.below || compareSemver(core, r.below) < 0))
  }
  return compareSemver(core, rule?.minNodeVersion || '24.9.0') >= 0
}

function formatNodeRequirement(rule) {
  const ranges = Array.isArray(rule?.allowedRanges) && rule.allowedRanges.length > 0 ? rule.allowedRanges : null
  if (ranges) {
    const parts = ranges.map(r => r.below ? `${r.min} ≤ 版本 < ${r.below}` : `≥ ${r.min}`)
    return parts.join(' 或 ') + (rule.requirementLabel ? `（${rule.requirementLabel}）` : '')
  }
  return `≥ ${rule?.minNodeVersion || '24.9.0'}`
}

export async function readCompatibilityPolicy(root) {
  const file = path.join(root, 'src', 'config', 'dsh-compatibility.json')
  try {
    return await readJson(file)
  } catch {
    return { minDshVersion: '0.2.0-rc.2', belowDshVersion: '0.4.0', blockedDshVersions: [], minNodeVersion: '24.9.0', nodeRequirements: [] }
  }
}

export async function evaluateRuntimeCompatibility(root, dshVersion, { nodeVersion = process.versions.node, policy = null } = {}) {
  const compat = policy || await readCompatibilityPolicy(root)
  const ver = String(dshVersion || '').trim()
  const rule = activeNodeRule(ver, compat)
  const base = {
    version: ver,
    nodeVersion: String(nodeVersion || '').replace(/^v/, ''),
    minNodeVersion: rule.minNodeVersion || compat.minNodeVersion || '24.9.0',
    nodeRequirementLabel: formatNodeRequirement(rule),
    allowedRange: `${compat.minDshVersion || '0.2.0-rc.2'} ≤ 版本 < ${compat.belowDshVersion || '0.4.0'}`,
  }
  if (!parseSemver(ver)) {
    return { ...base, compatible: false, reason: `无法识别 DSH 版本号：${ver || '未知'}` }
  }
  if ((compat.blockedDshVersions || []).includes(ver)) {
    return { ...base, compatible: false, reason: `DSH ${ver} 在不兼容黑名单中` }
  }
  const coreOnly = ver.replace(/-.*/, '')
  if (!compat.previewDshVersions?.includes(ver) && (
    (compat.minDshVersion && compareSemver(ver, compat.minDshVersion) < 0)
    || (compat.belowDshVersion && compareSemver(coreOnly, compat.belowDshVersion) >= 0))) {
    return { ...base, compatible: false, reason: `DSH ${ver} 不在当前酒馆支持范围内（${base.allowedRange}）` }
  }
  if (!isNodeCompatibleWithRule(nodeVersion, rule)) {
    return {
      ...base,
      compatible: false,
      needsApkForNode: true,
      reason: `DSH ${ver} 需要 Node.js ${base.nodeRequirementLabel}，当前 APK 内置 Node.js ${base.nodeVersion}，需升级新版 APK`,
    }
  }
  return { ...base, compatible: true, reason: '' }
}

function validateRuntimeId(id) {
  const clean = String(id || '').trim()
  if (!clean || clean === '.' || clean === '..' || !/^[0-9A-Za-z._-]+$/.test(clean)) {
    throw new Error(`无效的运行时标识：${id}`)
  }
  return clean
}

async function readRuntimeVersionFromDir(runtimeDir) {
  try {
    const pkg = await readJson(path.join(runtimeDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
    return String(pkg?.version || '').trim()
  } catch {
    return ''
  }
}

async function setRuntimeSymlink(root, slotId) {
  const linkPath = path.join(root, RUNTIME_LINK_REL)
  const target = `../../${RUNTIMES_DIR}/${slotId}/runtime`
  await mkdir(path.dirname(linkPath), { recursive: true })
  if (await lexists(linkPath)) {
    const info = await lstat(linkPath)
    if (info.isSymbolicLink()) {
      const current = await readlink(linkPath).catch(() => '')
      if (current === target) return
      await rm(linkPath, { force: true })
    } else {
      await rm(linkPath, { recursive: true, force: true })
    }
  }
  await symlink(target, linkPath)
}

/** 兼容旧版单目录布局：若 home/.dsh-tavern/runtime 是真实目录，平滑迁入 runtimes/<ver>/runtime 并改为软链接。 */
export async function ensureRuntimeSlots(root) {
  const runtimesRoot = path.join(root, RUNTIMES_DIR)
  const activeFile = path.join(root, ACTIVE_RUNTIME_FILE)
  const linkPath = path.join(root, RUNTIME_LINK_REL)
  await mkdir(runtimesRoot, { recursive: true })

  let state = null
  if (await exists(activeFile)) {
    try { state = await readJson(activeFile) } catch {}
  }

  if (await lexists(linkPath)) {
    const info = await lstat(linkPath)
    if (!info.isSymbolicLink() && info.isDirectory()) {
      const ver = await readRuntimeVersionFromDir(linkPath)
      if (ver) {
        const slotDir = path.join(runtimesRoot, ver)
        const slotRuntime = path.join(slotDir, 'runtime')
        await mkdir(slotDir, { recursive: true })
        if (!await exists(slotRuntime)) {
          await rename(linkPath, slotRuntime)
        } else {
          await rm(linkPath, { recursive: true, force: true })
        }
        const metaPath = path.join(slotDir, RUNTIME_META_FILE)
        if (!await exists(metaPath)) {
          await writeFile(metaPath, `${JSON.stringify({
            id: ver, version: ver, label: `DSH ${ver}`, channel: ver.includes('-') ? 'preview' : 'stable', from: 'apk',
          }, null, 2)}\n`)
        }
        await setRuntimeSymlink(root, ver)
        state = { active: state?.active || ver, bundled: state?.bundled || ver }
        await writeFile(activeFile, `${JSON.stringify(state, null, 2)}\n`)
      }
    }
  }

  const entries = (await listDir(runtimesRoot)).filter(e => e.isDirectory())
  const validIds = []
  for (const entry of entries) {
    const rtDir = path.join(runtimesRoot, entry.name, 'runtime')
    const ver = await readRuntimeVersionFromDir(rtDir)
    if (ver) validIds.push(entry.name)
  }

  let active = state?.active && validIds.includes(state.active) ? state.active : ''
  let bundled = state?.bundled && validIds.includes(state.bundled) ? state.bundled : ''
  if (!active && await lexists(linkPath)) {
    const info = await lstat(linkPath)
    if (info.isSymbolicLink()) {
      const resolved = (await readlink(linkPath).catch(() => '')).replace(/\\/g, '/')
      const m = resolved.match(/runtimes\/([^/]+)\/runtime\/?$/)
      if (m && validIds.includes(m[1])) active = m[1]
    }
  }
  if (!active && validIds.length > 0) active = bundled || validIds[0]
  if (!bundled && active) bundled = active

  if (active) {
    await setRuntimeSymlink(root, active)
    if (!state || state.active !== active || state.bundled !== bundled) {
      state = { active, bundled }
      await writeFile(activeFile, `${JSON.stringify(state, null, 2)}\n`)
    }
  }
  return { active, bundled, validIds }
}

async function currentSourceFingerprintSafe(root) {
  try {
    const marker = await readJson(path.join(root, 'src', MARKER))
    if (marker?.fingerprint) return String(marker.fingerprint)
  } catch {}
  try {
    return await fingerprint(path.join(root, 'src'))
  } catch {
    return ''
  }
}

async function refreshProfileDepsStampForHost(root) {
  const profileDir = path.join(root, PROFILE)
  const nodeModules = path.join(profileDir, 'node_modules')
  const pkgPath = path.join(profileDir, 'package.json')
  if (!await exists(path.join(nodeModules, '.modules.yaml')) || !await exists(pkgPath)) return false
  try {
    const modPath = path.join(root, 'src', 'bin', 'dependency-fingerprint.mjs')
    if (!await exists(modPath)) return false
    const { profileDependencyFingerprint, writeProfileDependencyStamp } = await import(pathToFileURL(modPath).href)
    const manifest = await readJson(pkgPath)
    const wsPath = path.join(profileDir, 'pnpm-workspace.yaml')
    const workspaceText = await exists(wsPath) ? await readFile(wsPath, 'utf8') : ''
    const fp = profileDependencyFingerprint({ manifest, workspaceText, profileDir })
    if (!fp) return false
    writeProfileDependencyStamp(profileDir, fp)
    return true
  } catch {
    return false
  }
}

async function saveProfileSlot(root, slotId, srcFp, { copy = false } = {}) {
  const profileDir = path.join(root, PROFILE)
  // 打包机（linux）生成的 .dsh-profile-deps.json 与设备平台（android）和改写后的设备路径不一致；
  // 归档已在本机运行正常的槽位前按本机真实平台与路径刷新指纹，确保后续离线切回直接命中复用、跳过 pnpm install。
  await refreshProfileDepsStampForHost(root)
  const slotProfile = path.join(root, RUNTIMES_DIR, slotId, 'profile-slot')
  const tmpSlot = `${slotProfile}.tmp`
  await rm(tmpSlot, { recursive: true, force: true })
  await mkdir(tmpSlot, { recursive: true })
  const saved = []
  for (const item of PROFILE_SLOT_ITEMS) {
    const from = path.join(profileDir, item)
    if (!await lexists(from)) continue
    const to = path.join(tmpSlot, item)
    if (copy) {
      if (item === 'node_modules') await copyTree(from, to)
      else await cp(from, to, { recursive: true, verbatimSymlinks: true })
    } else {
      await rename(from, to)
    }
    saved.push(item)
  }
  await writeFile(path.join(tmpSlot, '.slot-meta.json'), `${JSON.stringify({
    runtimeId: slotId, sourceFingerprint: srcFp, saved, savedAt: new Date().toISOString(),
  }, null, 2)}\n`)
  await rm(slotProfile, { recursive: true, force: true })
  await rename(tmpSlot, slotProfile)
  return saved
}

async function restoreProfileSlot(root, slotId, expectedSrcFp) {
  const slotProfile = path.join(root, RUNTIMES_DIR, slotId, 'profile-slot')
  const metaFile = path.join(slotProfile, '.slot-meta.json')
  if (!await exists(metaFile)) return { reused: false, reason: 'absent' }
  const meta = await readJson(metaFile)
  if (expectedSrcFp && meta.sourceFingerprint && meta.sourceFingerprint !== expectedSrcFp) {
    return { reused: false, reason: 'source-fingerprint-changed' }
  }
  if (!await exists(path.join(slotProfile, 'node_modules')) || !await exists(path.join(slotProfile, 'package.json'))) {
    return { reused: false, reason: 'incomplete' }
  }
  const profileDir = path.join(root, PROFILE)
  await mkdir(profileDir, { recursive: true })
  for (const item of PROFILE_SLOT_ITEMS) {
    const target = path.join(profileDir, item)
    await rm(target, { recursive: true, force: true })
    const from = path.join(slotProfile, item)
    if (await lexists(from)) {
      await rename(from, target)
    }
  }
  await rm(slotProfile, { recursive: true, force: true })
  return { reused: true }
}

async function runtimeList(root, opts = {}) {
  if (await lexists(path.join(root, RUNTIME_SWITCH_BACKUP))) throw new Error('运行时切换尚未结束。')
  const { active, bundled, validIds } = await ensureRuntimeSlots(root)
  const policy = await readCompatibilityPolicy(root)
  const nodeVersion = String(opts['node-version'] || process.versions.node).replace(/^v/, '')
  const srcFp = await currentSourceFingerprintSafe(root)
  const installed = []
  for (const id of validIds.sort((a, b) => compareSemver(b, a))) {
    const slotDir = path.join(root, RUNTIMES_DIR, id)
    const rtDir = path.join(slotDir, 'runtime')
    const version = await readRuntimeVersionFromDir(rtDir) || id
    let meta = {}
    try { meta = await readJson(path.join(slotDir, RUNTIME_META_FILE)) } catch {}
    const compat = await evaluateRuntimeCompatibility(root, version, { nodeVersion, policy })
    let hasProfileSlot = id === active
    if (!hasProfileSlot) {
      try {
        const slotMeta = await readJson(path.join(slotDir, 'profile-slot', '.slot-meta.json'))
        hasProfileSlot = Boolean(slotMeta && (!srcFp || !slotMeta.sourceFingerprint || slotMeta.sourceFingerprint === srcFp))
          && await exists(path.join(slotDir, 'profile-slot', 'node_modules'))
      } catch {}
    }
    const hasOfflineDeps = await exists(path.join(slotDir, 'offline-store'))
    installed.push({
      id,
      version,
      label: meta.label || `DSH ${version}`,
      channel: meta.channel || (version.includes('-') ? 'preview' : 'stable'),
      from: meta.from || (id === bundled ? 'apk' : 'download'),
      unpackedSize: Number(meta.unpackedSize) || 0,
      active: id === active,
      bundled: id === bundled,
      hasProfileSlot,
      offlineReady: hasProfileSlot || hasOfflineDeps,
      compatible: compat.compatible,
      reason: compat.reason,
      minNodeVersion: compat.minNodeVersion,
      nodeRequirementLabel: compat.nodeRequirementLabel,
    })
  }
  result({
    kind: 'runtime-list',
    active,
    bundled,
    nodeVersion,
    allowedRange: `${policy.minDshVersion || '0.2.0-rc.2'} ≤ 版本 < ${policy.belowDshVersion || '0.4.0'}`,
    installed,
  })
}

async function runtimeCheckCompat(root, opts = {}) {
  const version = String(opts.version || '').trim()
  const nodeVersion = String(opts['node-version'] || process.versions.node).replace(/^v/, '')
  const compat = await evaluateRuntimeCompatibility(root, version, { nodeVersion })
  result({ kind: 'runtime-compat', ...compat })
}

async function runtimeSwitchPrepare(root, opts = {}) {
  const targetId = validateRuntimeId(opts.id)
  const backupDir = path.join(root, RUNTIME_SWITCH_BACKUP)
  if (await lexists(backupDir)) throw new Error('已有未完成的运行时切换，请先恢复或提交。')
  const { active: prevId, bundled } = await ensureRuntimeSlots(root)
  if (!prevId) throw new Error('当前没有可切换的基准 DSH 运行时')
  const targetSlot = path.join(root, RUNTIMES_DIR, targetId)
  const targetRt = path.join(targetSlot, 'runtime')
  const targetVer = await readRuntimeVersionFromDir(targetRt)
  if (!targetVer) throw new Error(`目标运行时 ${targetId} 不完整或不存在`)

  const nodeVersion = String(opts['node-version'] || process.versions.node).replace(/^v/, '')
  const compat = await evaluateRuntimeCompatibility(root, targetVer, { nodeVersion })
  if (!compat.compatible) throw new Error(compat.reason)

  const prevVer = await readRuntimeVersionFromDir(path.join(root, RUNTIMES_DIR, prevId, 'runtime')) || prevId
  const storageCompat = await loadStorageCompatibility(root)
  const storagesRoot = path.join(root, STORAGES_REL)
  const storagesBackupRoot = path.join(root, STORAGES_BACKUP_REL)
  const restorePre04Storage = opts['restore-pre-04-storage'] === true
  const storageInspection = storageCompat.inspectStorageDomains(storagesRoot)

  const storageOptions = { storagesRoot, backupRoot: storagesBackupRoot, targetVersion: targetVer }
  if (storageCompat.isDshBelow04(targetVer) && storageInspection.hasV3Domains) {
    try {
      storageCompat.assertStorageCompatibleWithRuntime({ ...storageOptions, restorePre04Backup: restorePre04Storage, checkOnly: true })
    } catch (error) {
      throw withStorageResultDetails(error)
    }
  }
  if (storageInspection.corruptDomains.length) storageCompat.guardStorageActivation(storageOptions)

  if (prevId === targetId) {
    storageCompat.guardStorageActivation(storageOptions)
    result({
      kind: 'runtime-switch-prepared', noop: true, previous: prevId, target: targetId,
      targetVersion: targetVer, reusedProfileSlot: true,
      hasOfflineStore: await exists(path.join(targetSlot, 'offline-store')),
    })
    return
  }

  const staging = await mkdtemp(backupDir + '.staging-')
  let journalReady = false
  try {
    return await prepareRuntimeSwitch(root, { prevId, prevVer, bundled, targetId, targetVer, targetSlot,
      staging, backupDir, storageCompat, storageOptions, restorePre04Storage, markJournalReady: () => { journalReady = true } })
  } catch (error) {
    try {
      if (journalReady) await restoreRuntimeSwitch(root)
      else await rm(staging, { recursive: true, force: true })
    } catch (rollbackError) {
      throw new Error(error.message + '；切换回滚未完成：' + rollbackError.message)
    }
    throw error
  }
}

async function prepareRuntimeSwitch(root, {
  prevId, prevVer, bundled, targetId, targetVer, targetSlot, staging, backupDir,
  storageCompat, storageOptions, restorePre04Storage, markJournalReady,
}) {
  const { storagesRoot, backupRoot: storagesBackupRoot } = storageOptions
  await publishRuntimeSwitchImage(root, staging, backupDir, {
    previous: prevId, previousVersion: prevVer, target: targetId, targetVersion: targetVer, bundled,
  })
  markJournalReady()

  // 从 <0.4.0-0 跨入 >=0.4.0-0 时，留存持久化的 pre-dsh-0.4 存储备份（不随 runtimeCommit 删除）。
  let pre04Backup = null
  if (storageCompat.isDshBelow04(prevVer) && storageCompat.isDsh04OrLater(targetVer)) {
    status('正在持久化备份 DSH 0.4 升级前的工作区存储')
    pre04Backup = storageCompat.backupPre04Storages({
      storagesRoot,
      backupRoot: storagesBackupRoot,
      fromVersion: prevVer,
      toVersion: targetVer,
    })
  }

  // 降级到 <0.4.0-0 且显式允许恢复 pre-0.4 备份时：先归档当前 v3 再原子恢复 v2。
  let storageRestore = null
  if (storageCompat.isDshBelow04(targetVer)) {
    try {
      storageRestore = storageCompat.assertStorageCompatibleWithRuntime({
        storagesRoot,
        backupRoot: storagesBackupRoot,
        targetVersion: targetVer,
        restorePre04Backup: restorePre04Storage,
      })
    } catch (error) {
      throw withStorageResultDetails(error, 'storage-v3-downgrade-blocked')
    }
  }

  storageCompat.guardStorageActivation({ ...storageOptions, preparedUpgrade: Boolean(pre04Backup?.backupDir) })
  const srcFp = await currentSourceFingerprintSafe(root)
  // 把当前旧运行时的 profile 依赖树归档到旧槽位，供之后离线秒切回来。
  status(`正在保存当前运行环境（${prevId}）的离线快照`)
  await saveProfileSlot(root, prevId, srcFp, { copy: false })

  // 若目标槽位已有匹配的 profile-slot，直接原子换入；否则拷贝回旧 node_modules 供 pnpm 增量复用。
  const restored = await restoreProfileSlot(root, targetId, srcFp)
  if (!restored.reused) {
    const prevNodeModules = path.join(root, RUNTIMES_DIR, prevId, 'profile-slot', 'node_modules')
    if (await exists(prevNodeModules)) {
      await copyTree(prevNodeModules, path.join(root, PROFILE, 'node_modules'))
    }
    const prevPkg = path.join(root, RUNTIMES_DIR, prevId, 'profile-slot', 'package.json')
    if (await exists(prevPkg)) {
      await cp(prevPkg, path.join(root, PROFILE, 'package.json'))
    }
  }

  await setRuntimeSymlink(root, targetId)
  await writeRuntimeJson(path.join(root, ACTIVE_RUNTIME_FILE), { active: targetId, bundled })
  const journal = await readJson(path.join(backupDir, 'meta.json'))
  await writeSwitchJournal(backupDir, { ...journal, phase: 'prepared' })

  result({
    kind: 'runtime-switch-prepared',
    noop: false,
    previous: prevId,
    target: targetId,
    targetVersion: targetVer,
    reusedProfileSlot: restored.reused,
    hasOfflineStore: await exists(path.join(targetSlot, 'offline-store')),
    ...(pre04Backup?.backupDir ? {
      pre04StorageBackup: pre04Backup.backupDir,
      pre04StorageBackupCreated: Boolean(pre04Backup.backedUp),
      pre04StorageBackupReused: Boolean(pre04Backup.reused),
    } : {}),
    ...(storageRestore?.restored ? {
      restoredPre04Storage: true,
      archivedV3Dir: storageRestore.archivedV3Dir,
      restoredFromBackupDir: storageRestore.restoredFromBackupDir,
    } : {}),
  })
}

async function writeRuntimeJson(file, content) {
  const temporary = file + '.tmp-' + process.pid
  await writeFile(temporary, JSON.stringify(content) + '\n')
  await rename(temporary, file)
}

function writeSwitchJournal(backupDir, data) {
  return writeRuntimeJson(path.join(backupDir, 'meta.json'), { ...data, schema: 2 })
}

function runtimeSwitchPaths(root, { previous, target }) {
  return new Map([
    ...RUNTIME_SWITCH_PATHS.map(rel => [rel, path.join(root, rel)]),
    ['target-profile-slot', path.join(root, RUNTIMES_DIR, validateRuntimeId(target), 'profile-slot')],
    ['previous-profile-slot', path.join(root, RUNTIMES_DIR, validateRuntimeId(previous), 'profile-slot')],
  ])
}

// Profile dependency trees contain symlinks. Hash their exact targets without
// traversing them; only ordinary files and directories are copied recursively.
async function runtimeImageDigest(entry) {
  const hash = createHash('sha256')
  async function scan(file, rel) {
    const info = await lstat(file)
    if (info.isSymbolicLink()) hash.update(JSON.stringify([rel, 'link', await readlink(file)]) + '\n')
    else if (info.isDirectory()) {
      hash.update(JSON.stringify([rel, 'dir', info.mode & 0o777]) + '\n')
      for (const name of (await readdir(file)).sort()) await scan(path.join(file, name), path.join(rel, name))
    } else if (info.isFile()) {
      const bytes = createHash('sha256')
      for await (const chunk of createReadStream(file)) bytes.update(chunk)
      hash.update(JSON.stringify([rel, 'file', info.mode & 0o777, bytes.digest('hex')]) + '\n')
    } else throw new Error('恢复镜像包含不支持的文件：' + file)
  }
  try { await lstat(entry) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  await scan(entry, '')
  return hash.digest('hex')
}

async function publishRuntimeSwitchImage(root, staging, backupDir, meta) {
  if (await lexists(path.join(root, PROFILE_INSTALLATION_LOCK))) {
    throw new Error('Profile 安装尚未安全结束，未准备运行时切换。')
  }
  const image = {}
  for (const [rel, source] of runtimeSwitchPaths(root, meta)) {
    const expected = await runtimeImageDigest(source)
    if (expected !== null) {
      const destination = path.join(staging, rel)
      await copyTree(source, destination)
      if (await runtimeImageDigest(destination) !== expected || await runtimeImageDigest(source) !== expected) {
        throw new Error('备份期间运行时切换资料发生变化：' + rel)
      }
    }
    image[rel] = expected
  }
  await writeSwitchJournal(staging, { ...meta, image, ownerPid: process.pid })
  const active = await readJson(path.join(root, ACTIVE_RUNTIME_FILE))
  if (active.active !== meta.previous) throw new Error('活动运行时已变化，请重新发起切换。')
  // Concurrent preparation cannot replace a nonempty recovery directory.
  await rename(staging, backupDir)
}

async function retireRuntimeSwitch(root) {
  const backup = path.join(root, RUNTIME_SWITCH_BACKUP)
  const completed = backup + '.completed-' + process.pid
  await rename(backup, completed)
  await rm(completed, { recursive: true, force: true }).catch(() => {})
}

async function runtimeCommit(root) {
  const journal = await readJson(path.join(root, RUNTIME_SWITCH_BACKUP, 'meta.json'))
  const state = await readJson(path.join(root, ACTIVE_RUNTIME_FILE))
  if (journal.phase !== 'prepared' || state.active !== journal.target) {
    throw new Error('运行时切换尚未准备完成，不能提交。')
  }
  await retireRuntimeSwitch(root)
  await rm(path.join(root, 'pnpm-store'), { recursive: true, force: true }).catch(() => {})
  result({ kind: 'runtime-committed', active: state.active, bundled: state.bundled })
}

async function restoreRuntimeSwitch(root, { recover = false } = {}) {
  const backupDir = path.join(root, RUNTIME_SWITCH_BACKUP)
  const dshHome = path.join(root, 'home/.dsh-tavern')
  let ownership
  try {
    ownership = require.resolve('./installation-state.cjs')
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    ownership = require.resolve('../../../bin/installation-state.cjs')
  }
  const { acquireInstallation } = require(ownership)
  let lease
  try {
    // The installer rechecks abandoned writers under the generation fence.
    // Holding the new lease prevents an installer or second recovery from
    // starting while we restore profile files and publish the old runtime.
    lease = acquireInstallation({ dshHome, sourceRoot: path.join(root, 'src') })
  } catch (error) {
    if (error.code !== 'INSTALLATION_BUSY') throw error
    const detail = error.owner?.state === 'uncertain' ? '无法核实锁的所有者' : '尚未确认所有写入者均已退出'
    throw new Error('Profile 安装尚未安全结束（' + detail + '），已保留活动资料与恢复记录。', { cause: error })
  }
  try {
    if (recover && !await lexists(backupDir)) return { kind: 'runtime-recovery', noop: true }
    return await restoreRuntimeImage(root, backupDir)
  } finally {
    lease.release()
  }
}

async function restoreRuntimeImage(root, backupDir) {
  const meta = await readJson(path.join(backupDir, 'meta.json'))
  if (Number.isSafeInteger(meta.ownerPid) && meta.ownerPid > 1 && meta.ownerPid !== process.pid) {
    try {
      process.kill(meta.ownerPid, 0)
      throw new Error('运行时切换工具仍在运行，已保留恢复记录。')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  const prevId = validateRuntimeId(meta.previous)
  const targetId = validateRuntimeId(meta.target)
  const paths = runtimeSwitchPaths(root, meta)
  if (meta.schema !== 2 || !meta.image || Object.keys(meta.image).length !== paths.size) {
    throw new Error('恢复镜像缺少完整校验清单，已保留活动数据与恢复记录。')
  }
  const oldVersion = await readRuntimeVersionFromDir(path.join(root, RUNTIMES_DIR, prevId, 'runtime'))
  if (!oldVersion || oldVersion !== meta.previousVersion) {
    throw new Error('原运行时缺失或版本已变化，已保留活动数据与恢复记录。')
  }
  // Check all recovery sources before changing any destination. The images are
  // kept until publication succeeds, so recovery can be entered again.
  for (const rel of paths.keys()) {
    try {
      if (await runtimeImageDigest(path.join(backupDir, rel)) === meta.image[rel]) continue
    } catch (error) {
      throw new Error('无法校验恢复镜像：' + rel + '；' + error.message, { cause: error })
    }
    throw new Error('恢复镜像内容缺失或校验失败：' + rel + '；已保留活动数据与恢复记录。')
  }
  const restored = []
  for (const [rel, target] of paths) {
    if (meta.image[rel] === null) {
      await rm(target, { recursive: true, force: true })
      continue
    }
    const staging = target + '.runtime-restore'
    await copyTree(path.join(backupDir, rel), staging)
    await restorePathAtomically(staging, target)
    restored.push(rel)
  }

  // Publish the old pointer only after its profile and stores are back.
  await setRuntimeSymlink(root, prevId)
  await writeRuntimeJson(path.join(root, ACTIVE_RUNTIME_FILE), { active: prevId, bundled: meta.bundled || prevId })
  await retireRuntimeSwitch(root)
  await rm(path.join(root, 'pnpm-store'), { recursive: true, force: true }).catch(() => {})
  return { kind: 'runtime-rolled-back', active: prevId, target: targetId, restored }
}

async function runtimeRecover(root) {
  const backupDir = path.join(root, RUNTIME_SWITCH_BACKUP)
  if (!await lexists(backupDir)) return result({ kind: 'runtime-recovery', noop: true })
  result(await restoreRuntimeSwitch(root, { recover: true }))
}

async function runtimeGuard(root, opts) {
  const recoveryDir = path.join(root, RUNTIME_SWITCH_BACKUP)
  if (opts.prepared !== true && await lexists(recoveryDir)) throw new Error('启动前需要先恢复未完成的运行时切换。')
  const storage = await loadStorageCompatibility(root)
  const version = await readRuntimeVersionFromDir(path.join(root, RUNTIME_LINK_REL))
  const journal = opts.prepared === true ? await readJson(path.join(recoveryDir, 'meta.json')) : null
  const active = journal ? await readJson(path.join(root, ACTIVE_RUNTIME_FILE)) : null
  if (journal && (journal.phase !== 'prepared' || journal.target !== active.active || journal.targetVersion !== version)) {
    throw new Error('运行时切换记录与待启动版本不一致。')
  }
  storage.guardStorageActivation({
    storagesRoot: path.join(root, STORAGES_REL), backupRoot: path.join(root, STORAGES_BACKUP_REL),
    targetVersion: version, preparedUpgrade: Boolean(journal),
  })
  return { kind: 'runtime-storage-checked', version, prepared: Boolean(journal) }
}

async function runtimeRemove(root, opts = {}) {
  if (await lexists(path.join(root, RUNTIME_SWITCH_BACKUP))) throw new Error('运行时切换尚未结束。')
  const id = validateRuntimeId(opts.id)
  const { active } = await ensureRuntimeSlots(root)
  if (id === active) throw new Error('不能删除当前正在使用的 DSH 运行时，请先切换到其他版本')
  const slotDir = path.join(root, RUNTIMES_DIR, id)
  if (!await exists(slotDir)) throw new Error(`找不到运行时槽位：${id}`)
  await rm(slotDir, { recursive: true, force: true })
  result({ kind: 'runtime-removed', id })
}

/**
 * 覆盖安装新版 APK 后调用：检查用户此前选中的运行时是否仍兼容新源码与新 Node。
 * - 若兼容：保持用户选中的运行时并更新 bundled 标记，返回 needsAlign 告知是否需重跑一次安装器对齐 profile。
 * - 若不兼容或缺失：拟切回新 APK 内置默认运行时；但若 storages/ 已是 DSH 0.4+ v3 且目标内置运行时 <0.4.0-0，
 *   禁止静默切入 version-mismatch 崩溃，改为返回 storageVersionMismatch 与备份可用状态（仅显式要求时恢复）。
 */
async function runtimeReconcile(root, opts = {}) {
  if (await lexists(path.join(root, RUNTIME_SWITCH_BACKUP))) throw new Error('APK 运行时对齐前需要先恢复未完成的切换。')
  const bundledId = validateRuntimeId(opts.bundled)
  const nodeVersion = String(opts['node-version'] || process.versions.node).replace(/^v/, '')
  const activeFile = path.join(root, ACTIVE_RUNTIME_FILE)
  const prevState = await exists(activeFile) ? await readJson(activeFile).catch(() => null) : null
  const preferred = validateRuntimeId(typeof opts.preferred === 'string' && opts.preferred.trim()
    ? opts.preferred.trim()
    : (prevState?.active || bundledId))
  const storageCompat = await loadStorageCompatibility(root)
  const storagesRoot = path.join(root, STORAGES_REL)
  const storagesBackupRoot = path.join(root, STORAGES_BACKUP_REL)
  const bundledVer = await readRuntimeVersionFromDir(path.join(root, RUNTIMES_DIR, bundledId, 'runtime')) || bundledId
  const requireBundledProfile = () => {
    if (prevState?.active !== bundledId) throw new Error('APK 内置 Profile 尚未激活，无法直接回退或准备对齐。')
  }
  const guardTargetActivation = (targetVer, targetId, { previous = null, fallbackReason = '' } = {}) => {
    try {
      storageCompat.guardStorageActivation({ storagesRoot, backupRoot: storagesBackupRoot, targetVersion: targetVer })
      return { blocked: false, storageFields: {} }
    } catch (error) {
      return {
        blocked: true,
        payload: {
          kind: 'runtime-reconciled', action: 'blocked', previous, active: prevState?.active || preferred,
          bundled: bundledId, bundledVersion: bundledVer, attemptedTarget: targetId, attemptedVersion: targetVer,
          needsAlign: false, storageVersionMismatch: true, backupAvailable: Boolean(error.backupAvailable),
          latestBackupDir: error.latestBackupDir || null,
          v3Domains: error.v3Domains || [],
          reason: fallbackReason ? fallbackReason + '；' + error.message : error.message,
        },
      }
    }
  }

  if (preferred === bundledId) {
    const guard = guardTargetActivation(bundledVer, bundledId)
    if (guard.blocked) {
      result(guard.payload)
      return
    }
    requireBundledProfile()
    await setRuntimeSymlink(root, bundledId)
    await writeFile(activeFile, `${JSON.stringify({ active: bundledId, bundled: bundledId }, null, 2)}\n`)
    result({
      kind: 'runtime-reconciled',
      action: 'bundled',
      active: bundledId,
      bundled: bundledId,
      needsAlign: false,
      ...guard.storageFields,
    })
    return
  }

  const preferredRt = path.join(root, RUNTIMES_DIR, preferred, 'runtime')
  const preferredVer = await readRuntimeVersionFromDir(preferredRt)
  if (!preferredVer) {
    const reason = `此前选择的运行时 ${preferred} 已不存在，已自动切回内置版本 ${bundledId}`
    const guard = guardTargetActivation(bundledVer, bundledId, {
      previous: preferred,
      fallbackReason: `此前选择的运行时 ${preferred} 已不存在，拟切回内置版本 ${bundledId}`,
    })
    if (guard.blocked) {
      result(guard.payload)
      return
    }
    requireBundledProfile()
    await setRuntimeSymlink(root, bundledId)
    await writeFile(activeFile, `${JSON.stringify({ active: bundledId, bundled: bundledId }, null, 2)}\n`)
    result({
      kind: 'runtime-reconciled',
      action: 'fallback',
      previous: preferred,
      active: bundledId,
      bundled: bundledId,
      needsAlign: false,
      reason,
      ...guard.storageFields,
    })
    return
  }

  const compat = await evaluateRuntimeCompatibility(root, preferredVer, { nodeVersion })
  if (!compat.compatible) {
    const reason = `此前选择的 DSH ${preferredVer} 与新版不兼容（${compat.reason}），已自动切回内置版本 ${bundledId}`
    const guard = guardTargetActivation(bundledVer, bundledId, {
      previous: preferred,
      fallbackReason: `此前选择的 DSH ${preferredVer} 与新版不兼容（${compat.reason}），拟切回内置版本 ${bundledId}`,
    })
    if (guard.blocked) {
      result(guard.payload)
      return
    }
    requireBundledProfile()
    await setRuntimeSymlink(root, bundledId)
    await writeFile(activeFile, `${JSON.stringify({ active: bundledId, bundled: bundledId }, null, 2)}\n`)
    result({
      kind: 'runtime-reconciled',
      action: 'fallback',
      previous: preferred,
      active: bundledId,
      bundled: bundledId,
      needsAlign: false,
      reason,
      ...guard.storageFields,
    })
    return
  }

  const keepGuard = guardTargetActivation(preferredVer, preferred, { previous: preferred })
  if (keepGuard.blocked) {
    result(keepGuard.payload)
    return
  }

  // The fresh APK has published the bundled slot. Journal its full profile
  // and dependency links before trying the user's preferred runtime.
  requireBundledProfile()
  const backupDir = path.join(root, RUNTIME_SWITCH_BACKUP)
  const staging = await mkdtemp(backupDir + '.staging-')
  let ready = false
  let restored
  try {
    await publishRuntimeSwitchImage(root, staging, backupDir, {
      previous: bundledId, previousVersion: bundledVer, target: preferred, targetVersion: preferredVer, bundled: bundledId,
    })
    ready = true
    const srcFp = await currentSourceFingerprintSafe(root)
    await saveProfileSlot(root, bundledId, srcFp, { copy: true })
    restored = await restoreProfileSlot(root, preferred, srcFp)
    await setRuntimeSymlink(root, preferred)
    await writeRuntimeJson(activeFile, { active: preferred, bundled: bundledId })
    const journal = await readJson(path.join(backupDir, 'meta.json'))
    await writeSwitchJournal(backupDir, { ...journal, phase: 'prepared' })
  } catch (error) {
    if (ready) await restoreRuntimeSwitch(root)
    else await rm(staging, { recursive: true, force: true })
    throw error
  }
  result({
    kind: 'runtime-reconciled',
    action: 'kept',
    active: preferred,
    activeVersion: preferredVer,
    bundled: bundledId,
    reusedProfileSlot: restored.reused,
    hasOfflineStore: await exists(path.join(root, RUNTIMES_DIR, preferred, 'offline-store')),
    needsAlign: true,
    ...keepGuard.storageFields,
  })
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const opts = options(rest)
  if (command === 'fingerprint') return console.log(await fingerprint(opts._[0]))
  if (command === 'runtime-fingerprint') return console.log(await runtimeFingerprint(opts._[0]))
  if (command === 'agy-deps-fingerprint') return console.log(await agyDepsFingerprint(opts._[0]))
  const root = opts.root
  if (!root) throw new Error('缺少 --root')
  if (command === 'check') return check(root, opts)
  if (command === 'stage') return stage(root, opts)
  if (command === 'swap') return swap(root, opts)
  if (command === 'backup') return backup(root, opts)
  if (command === 'install') return install(root, opts)
  if (command === 'commit') return commit(root)
  if (command === 'rollback') return rollback(root)
  if (command === 'runtime-list') return runtimeList(root, opts)
  if (command === 'runtime-check-compat') return runtimeCheckCompat(root, opts)
  if (command === 'runtime-switch-prepare') return runtimeSwitchPrepare(root, opts)
  if (command === 'runtime-commit') return runtimeCommit(root)
  if (command === 'runtime-rollback') return result(await restoreRuntimeSwitch(root))
  if (command === 'runtime-recover') return runtimeRecover(root)
  if (command === 'runtime-guard') return result(await runtimeGuard(root, opts))
  if (command === 'runtime-remove') return runtimeRemove(root, opts)
  if (command === 'runtime-reconcile') return runtimeReconcile(root, opts)
  throw new Error('未知命令：' + command)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('source-update.mjs')) {
  main().catch(error => {
    result({
      kind: 'error',
      error: String(error?.message || error),
      ...(error?.resultDetails || {}),
    })
    process.exitCode = 1
  })
}
