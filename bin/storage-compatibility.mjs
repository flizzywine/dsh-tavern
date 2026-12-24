import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

// Upstream @deepseek-ai/dsh-workspace (version 3, compatibleVersions [2]) and
// @deepseek-ai/dsh-schedule (version 3, compatibleVersions [1, 2]) auto-upgrade
// their JSON units on DSH >= 0.4.0-0. Older (< 0.4.0-0) hosts reject v3 with
// `version-mismatch`.
export const STORAGE_V3_MIN_DSH_VERSION = '0.4.0-0'
export const PRE_04_BACKUP_PREFIX = 'pre-dsh-0.4-'
export const V3_ARCHIVE_PREFIX = 'v3-before-downgrade-'
export const STORAGE_BACKUP_SCHEMA_VERSION = 2

export const TRACKED_STORAGE_DOMAINS = Object.freeze({
  workspace: Object.freeze({ name: 'workspace', file: 'workspace.json', minV3Version: 3, pre04MaxVersion: 2 }),
  schedule: Object.freeze({ name: 'schedule', file: 'schedule.json', minV3Version: 3, pre04MaxVersion: 2 }),
})

const SQLITE_EXTENSIONS = new Set(['.sqlite', '.sqlite3', '.db'])
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function parseDshSemver(version) {
  const clean = String(version || '').trim().replace(/^v/i, '').replace(/\+.*$/, '')
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

export function compareDshSemver(a, b) {
  const x = parseDshSemver(a)
  const y = parseDshSemver(b)
  if (!x || !y) return null
  for (let i = 0; i < 3; i += 1) {
    if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i]
  }
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    const pn = /^\d+$/.test(p)
    const qn = /^\d+$/.test(q)
    if (pn && qn) return Number(p) - Number(q)
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

// Treats 0.4.0-0, 0.4.0-alpha.1, 0.4.0, 0.5.0-alpha.1 as >= 0.4.0-0;
// 0.3.99, 0.3.0-rc.4, 0.2.2-rc.5 as < 0.4.0-0. Invalid versions return false.
export function isDsh04OrLater(version) {
  const cmp = compareDshSemver(version, STORAGE_V3_MIN_DSH_VERSION)
  return cmp !== null && cmp >= 0
}

export function isDshBelow04(version) {
  const cmp = compareDshSemver(version, STORAGE_V3_MIN_DSH_VERSION)
  return cmp !== null && cmp < 0
}

export function isRestorePre04StorageEnabled(env = process.env) {
  return /^(1|true|yes)$/i.test(String(env?.DSH_TAVERN_RESTORE_PRE_04_STORAGE || '').trim())
}

export function defaultStoragePaths(dshHome, profile = 'tavern') {
  const profileDataRoot = path.join(path.resolve(dshHome), 'profile-data', profile)
  return {
    storagesRoot: path.join(profileDataRoot, 'storages'),
    backupRoot: path.join(profileDataRoot, 'storages-backups'),
  }
}

function sha256Buffer(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function sha256FileSync(filePath) {
  return sha256Buffer(readFileSync(filePath))
}

function renameWithRetrySync(from, to, { timeout = 5000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout
  for (;;) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error
      if (Date.now() >= deadline) throw error
      sleepSync(Math.min(interval, Math.max(1, deadline - Date.now())))
    }
  }
}

function copyTreeSync(from, to) {
  const info = lstatSync(from)
  if (!info.isFile() && !info.isDirectory()) throw new Error('存储目录包含链接或特殊文件：' + from)
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true })
    for (const name of readdirSync(from)) {
      copyTreeSync(path.join(from, name), path.join(to, name))
    }
    return
  }
  mkdirSync(path.dirname(to), { recursive: true })
  copyFileSync(from, to)
}

function removeTreeSync(target, { retries = 10, retryDelay = 50 } = {}) {
  let info
  try { info = lstatSync(target) } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  if (info.isDirectory()) {
    for (const name of readdirSync(target)) {
      removeTreeSync(path.join(target, name), { retries, retryDelay })
    }
  }
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (info.isDirectory()) rmdirSync(target)
      else unlinkSync(target)
      return
    } catch (error) {
      if (error?.code === 'ENOENT') return
      if (info.isSymbolicLink() && ['EPERM', 'EISDIR'].includes(error?.code)) {
        try { rmdirSync(target); return } catch {}
      }
      if (attempt >= retries || !['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(error?.code)) throw error
      sleepSync(retryDelay)
    }
  }
}

function writeJsonAtomicSync(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', flush: true })
    renameWithRetrySync(tmpPath, filePath)
  } catch (error) {
    try { removeTreeSync(tmpPath) } catch {}
    throw error
  }
}

function formatTimestamp(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}-${pad(date.getUTCMilliseconds(), 3)}`
}

function uniqueDirectoryPath(parentDir, baseName) {
  let candidate = path.join(parentDir, baseName)
  for (let suffix = 2; existsSync(candidate); suffix += 1) {
    candidate = path.join(parentDir, `${baseName}-${suffix}`)
  }
  return candidate
}

function collectFilesManifestSync(rootDir) {
  const files = Object.create(null)
  const checksums = Object.create(null)
  if (!rootDir || !existsSync(rootDir)) return { files, checksums }
  const rootAbs = path.resolve(rootDir)

  if (!lstatSync(rootAbs).isDirectory()) throw new Error('存储根必须为真实目录：' + rootAbs)
  function visit(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    if (currentDir !== rootAbs && !entries.length) {
      const key = path.relative(rootAbs, currentDir).split(path.sep).join('/') + '/'
      checksums[key] = sha256Buffer('')
    }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const info = lstatSync(fullPath)
      if (info.isDirectory()) {
        visit(fullPath)
        continue
      }
      if (!info.isFile()) throw new Error('存储目录包含链接或特殊文件：' + fullPath)
      const relPosix = path.relative(rootAbs, fullPath).split(path.sep).join('/')
      const content = readFileSync(fullPath)
      const sha256 = sha256Buffer(content)
      files[relPosix] = { sha256, size: content.length }
      checksums[relPosix] = sha256
    }
  }

  visit(rootAbs)
  return { files, checksums }
}

function sameChecksums(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keysA = Object.keys(a).sort()
  const keysB = Object.keys(b).sort()
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]
    if (key !== keysB[i]) return false
    if (String(a[key]).toLowerCase() !== String(b[key]).toLowerCase()) return false
  }
  return true
}

function extractStorageVersion(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null
  if (typeof doc.unit?.version === 'number' && Number.isInteger(doc.unit.version)) {
    return doc.unit.version
  }
  if (typeof doc.version === 'number' && Number.isInteger(doc.version)) {
    return doc.version
  }
  return null
}

function inspectDomainFile(storagesRoot, domainSpec) {
  const filePath = storagesRoot ? path.join(storagesRoot, domainSpec.file) : ''
  const base = {
    domain: domainSpec.name,
    file: domainSpec.file,
    path: filePath,
    exists: false,
    version: null,
    status: 'missing',
    sha256: null,
    error: null,
  }
  if (!filePath) return base
  let info
  try {
    info = lstatSync(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') return base
    return { ...base, exists: true, status: 'corrupt', error: String(error?.message || error) }
  }
  if (!info.isFile()) {
    return { ...base, exists: true, status: 'corrupt', error: `${domainSpec.file} 不是常规文件` }
  }
  let rawBytes
  try {
    rawBytes = readFileSync(filePath)
  } catch (error) {
    return { ...base, exists: true, status: 'corrupt', error: String(error?.message || error) }
  }
  const sha256 = sha256Buffer(rawBytes)
  const text = rawBytes.toString('utf8').replace(/^\uFEFF/, '')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { ...base, exists: true, status: 'corrupt', sha256, error: `JSON 解析失败：${error?.message || error}` }
  }
  const version = extractStorageVersion(parsed)
  if (version === null) {
    return { ...base, exists: true, status: 'corrupt', sha256, error: '缺少有效的整数 version 字段' }
  }
  return { ...base, exists: true, version, status: 'ok', sha256, error: null }
}

/**
 * 检查 profile-data/<profile>/storages 中的核心存储域（workspace.json、schedule.json）
 * 与可能存在的 SQLite 存储文件。文件缺失或损坏时安全降级报告，不抛出异常。
 */
export function inspectStorageDomains(storagesRoot) {
  const resolvedRoot = storagesRoot ? path.resolve(storagesRoot) : ''
  let rootExists = false
  if (resolvedRoot) {
    try { rootExists = statSync(resolvedRoot).isDirectory() } catch { rootExists = false }
  }
  const domains = {}
  const v3Domains = []
  const pre04Domains = []
  const corruptDomains = []
  let maxTrackedVersion = null

  for (const [key, spec] of Object.entries(TRACKED_STORAGE_DOMAINS)) {
    const info = rootExists
      ? inspectDomainFile(resolvedRoot, spec)
      : {
        domain: spec.name,
        file: spec.file,
        path: resolvedRoot ? path.join(resolvedRoot, spec.file) : '',
        exists: false,
        version: null,
        status: 'missing',
        sha256: null,
        error: null,
      }
    domains[key] = info
    if (info.status === 'ok' && info.version !== null) {
      if (maxTrackedVersion === null || info.version > maxTrackedVersion) {
        maxTrackedVersion = info.version
      }
      if (info.version >= spec.minV3Version) v3Domains.push(info)
      else if (info.version <= spec.pre04MaxVersion) pre04Domains.push(info)
    } else if (info.status === 'corrupt') {
      corruptDomains.push(info)
    }
  }

  const sqliteFiles = []
  if (rootExists) {
    try {
      for (const entry of readdirSync(resolvedRoot, { withFileTypes: true })) {
        if (!entry.isFile()) continue
        const ext = path.extname(entry.name).toLowerCase()
        if (SQLITE_EXTENSIONS.has(ext)) {
          sqliteFiles.push(entry.name)
        }
      }
      sqliteFiles.sort()
    } catch {}
  }

  return {
    storagesRoot: resolvedRoot,
    exists: rootExists,
    domains,
    sqliteFiles,
    v3Domains,
    pre04Domains,
    corruptDomains,
    hasV3Domains: v3Domains.length > 0,
    hasPre04Domains: pre04Domains.length > 0,
    maxTrackedVersion,
  }
}

/**
 * 校验单个 pre-dsh-0.4 备份目录的 meta.json、SHA-256 校验和与存储域版本（必须不含 v3）。
 */
export function verifyPre04Backup(backupDir) {
  const resolvedDir = path.resolve(backupDir)
  const name = path.basename(resolvedDir)
  const metaPath = path.join(resolvedDir, 'meta.json')
  if (!lstatSync(resolvedDir, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(metaPath, { throwIfNoEntry: false })?.isFile()) {
    return { valid: false, backupDir: resolvedDir, name, reason: '缺少 meta.json' }
  }
  let meta
  try {
    meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    return { valid: false, backupDir: resolvedDir, name, reason: `meta.json 无法解析：${error?.message || error}` }
  }
  if (!meta || typeof meta !== 'object' || meta.kind !== 'pre-dsh-0.4-storage-backup') {
    return { valid: false, backupDir: resolvedDir, name, reason: 'meta.json 标识不匹配' }
  }
  const storagesSubdir = typeof meta.storagesSubdir === 'string' && meta.storagesSubdir ? meta.storagesSubdir : 'storages'
  const storagesDir = path.resolve(resolvedDir, storagesSubdir)
  if (storagesSubdir !== 'storages') {
    return { valid: false, backupDir: resolvedDir, name, reason: 'meta.json 中 storagesSubdir 路径非法' }
  }
  if (!existsSync(storagesDir)) {
    return { valid: false, backupDir: resolvedDir, name, reason: '备份缺少 storages 目录' }
  }
  const checksums = meta.checksums
  if (!checksums || typeof checksums !== 'object' || Array.isArray(checksums) || Object.keys(checksums).length === 0) {
    return { valid: false, backupDir: resolvedDir, name, reason: 'meta.json 缺少有效的 checksums 清单' }
  }
  try {
    const actual = collectFilesManifestSync(storagesDir)
    if (!sameChecksums(actual.checksums, checksums)) {
      return { valid: false, backupDir: resolvedDir, name, reason: '备份文件清单或 SHA-256 校验失败' }
    }
  } catch (error) {
    return { valid: false, backupDir: resolvedDir, name, reason: error.message }
  }
  const inspection = inspectStorageDomains(storagesDir)
  if (inspection.hasV3Domains) {
    return { valid: false, backupDir: resolvedDir, name, reason: '备份内包含 v3+ 存储域，不能作为 pre-0.4 恢复源' }
  }
  if (inspection.corruptDomains.length) {
    return { valid: false, backupDir: resolvedDir, name, reason: '升级前的存储域已损坏' }
  }
  if (!inspection.hasPre04Domains) {
    return { valid: false, backupDir: resolvedDir, name, reason: '备份内不包含有效的 v2（<=2）核心存储域' }
  }
  return { valid: true, backupDir: resolvedDir, name, meta, storagesDir, inspection, reason: '' }
}

/**
 * 列出并校验 backupRoot 下全部 pre-dsh-0.4-* 备份，按时间从新到旧排序。
 */
export function findLatestVerifiedPre04Backup(backupRoot) {
  if (!backupRoot || !existsSync(backupRoot)) {
    return { hasVerifiedBackup: false, validBackup: null, validBackups: [], invalidBackups: [] }
  }
  const resolvedRoot = path.resolve(backupRoot)
  let entries = []
  try {
    entries = readdirSync(resolvedRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.startsWith(PRE_04_BACKUP_PREFIX))
      .map(entry => entry.name)
  } catch {
    return { hasVerifiedBackup: false, validBackup: null, validBackups: [], invalidBackups: [] }
  }

  const inspected = entries.map(name => {
    const dir = path.join(resolvedRoot, name)
    const checked = verifyPre04Backup(dir)
    const sortKey = checked.meta?.createdAt || name
    return { ...checked, sortKey }
  })
  inspected.sort((a, b) => {
    const cmp = String(b.sortKey).localeCompare(String(a.sortKey))
    return cmp !== 0 ? cmp : b.name.localeCompare(a.name)
  })

  const validBackups = inspected.filter(item => item.valid)
  // A → B → A can reuse A. Never substitute B if A is missing or corrupt.
  const binding = readMigrationBinding(resolvedRoot)
  const selected = binding
    ? validBackups.find(item => item.name === binding.name && sha256FileSync(path.join(item.backupDir, 'meta.json')) === binding.digest)
    : (inspected.length === 1 && validBackups[0]?.meta.schemaVersion === 1 ? validBackups[0] : null)
  const invalidBackups = inspected.filter(item => !item.valid)
  return {
    hasVerifiedBackup: Boolean(selected),
    validBackup: selected || null,
    validBackups,
    invalidBackups,
  }
}

/**
 * 跨入 DSH >= 0.4.0-0 前，若当前 storages 仍为 v2（<=2），将完整 storages/
 * 持久备份至 <backupRoot>/pre-dsh-0.4-<timestamp>/ 并写入 meta.json 与 SHA-256。
 * 若已存在内容完全一致且通过校验的备份，幂等复用不重复创建。
 */
function createSnapshot({ storagesRoot, backupRoot, fromVersion = '', toVersion = '', now = () => new Date() }) {
  const inspection = inspectStorageDomains(storagesRoot)
  if (!isDsh04OrLater(toVersion)) {
    return { backedUp: false, reused: false, skipped: true, reason: 'target-below-0.4', backupDir: null, meta: null, inspection }
  }
  const normalizedFrom = String(fromVersion || '').trim()
  if (normalizedFrom && isDsh04OrLater(normalizedFrom)) {
    return { backedUp: false, reused: false, skipped: true, reason: 'already-0.4', backupDir: null, meta: null, inspection }
  }
  if (!inspection.exists || !inspection.hasPre04Domains) {
    return { backedUp: false, reused: false, skipped: true, reason: 'no-pre-04-storages', backupDir: null, meta: null, inspection }
  }
  if (inspection.hasV3Domains) {
    return { backedUp: false, reused: false, skipped: true, reason: 'already-v3', backupDir: null, meta: null, inspection }
  }
  if (!backupRoot) {
    throw new Error('缺少 backupRoot，无法创建 pre-dsh-0.4 存储备份。')
  }

  const resolvedStorages = path.resolve(storagesRoot)
  const resolvedBackupRoot = path.resolve(backupRoot)
  const currentManifest = collectFilesManifestSync(resolvedStorages)
  if (Object.keys(currentManifest.checksums).length === 0) {
    return { backedUp: false, reused: false, skipped: true, reason: 'empty-storages', backupDir: null, meta: null, inspection }
  }

  // 幂等检查：若已有内容完全一致且 SHA-256 校验通过的 pre-dsh-0.4 备份，直接复用。
  const existing = findLatestVerifiedPre04Backup(resolvedBackupRoot)
  for (const candidate of existing.validBackups) {
    if (sameChecksums(candidate.meta.checksums, currentManifest.checksums)) {
      return {
        backedUp: false,
        reused: true,
        skipped: false,
        reason: 'identical-backup-exists',
        backupDir: candidate.backupDir,
        meta: candidate.meta,
        inspection,
      }
    }
  }

  mkdirSync(resolvedBackupRoot, { recursive: true })
  const createdDate = now instanceof Date ? now : now()
  const stamp = formatTimestamp(createdDate)
  const finalDir = uniqueDirectoryPath(resolvedBackupRoot, `${PRE_04_BACKUP_PREFIX}${stamp}`)
  const stagingDir = path.join(resolvedBackupRoot, `.${path.basename(finalDir)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)

  try {
    const stagedStorages = path.join(stagingDir, 'storages')
    copyTreeSync(resolvedStorages, stagedStorages)
    const copiedManifest = collectFilesManifestSync(stagedStorages)
    if (!sameChecksums(copiedManifest.checksums, currentManifest.checksums)) {
      throw new Error('备份期间 storages/ 内容发生变化，SHA-256 不一致，已中止本次备份。')
    }
    const domainVersions = Object.fromEntries(
      Object.entries(inspection.domains)
        .filter(([, detail]) => detail.status === 'ok' && detail.version !== null)
        .map(([key, detail]) => [key, detail.version]),
    )
    const meta = {
      schemaVersion: STORAGE_BACKUP_SCHEMA_VERSION,
      kind: 'pre-dsh-0.4-storage-backup',
      createdAt: createdDate.toISOString(),
      fromVersion: normalizedFrom || null,
      toVersion: String(toVersion).trim(),
      storagesSubdir: 'storages',
      domains: domainVersions,
      files: copiedManifest.files,
      checksums: copiedManifest.checksums,
    }
    writeJsonAtomicSync(path.join(stagingDir, 'meta.json'), meta)
    const verified = verifyPre04Backup(stagingDir)
    if (!verified.valid) {
      throw new Error(`新创建的 pre-dsh-0.4 备份未通过自检：${verified.reason}`)
    }
    renameWithRetrySync(stagingDir, finalDir)
    return {
      backedUp: true,
      reused: false,
      skipped: false,
      reason: 'created',
      backupDir: finalDir,
      meta,
      inspection,
    }
  } catch (error) {
    try { removeTreeSync(stagingDir) } catch {}
    throw error
  }
}

export const MIGRATION_FILE = 'active-migration.json'

function readMigrationBinding(root) {
  const file = path.join(root, MIGRATION_FILE)
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return null
  if (!info.isFile()) throw new Error('升级快照记录必须是普通文件。')
  const state = JSON.parse(readFileSync(file, 'utf8'))
  if (!state?.name || !state.digest) throw new Error('升级快照记录损坏，已停止恢复。')
  return state
}

export function backupPre04Storages(options) {
  const snapshot = createSnapshot(options)
  if (snapshot.backupDir) {
    writeJsonAtomicSync(path.join(options.backupRoot, MIGRATION_FILE), {
      name: path.basename(snapshot.backupDir),
      digest: sha256FileSync(path.join(snapshot.backupDir, 'meta.json')),
    })
  }
  return snapshot
}

function archiveV3StoragesSync({ storagesRoot, backupRoot, targetVersion, restoredFromBackupDir, inspection, now }) {
  const resolvedStorages = path.resolve(storagesRoot)
  const resolvedBackupRoot = path.resolve(backupRoot)
  mkdirSync(resolvedBackupRoot, { recursive: true })
  const archivedDate = now instanceof Date ? now : now()
  const stamp = formatTimestamp(archivedDate)
  const finalDir = uniqueDirectoryPath(resolvedBackupRoot, `${V3_ARCHIVE_PREFIX}${stamp}`)
  const stagingDir = path.join(resolvedBackupRoot, `.${path.basename(finalDir)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)

  try {
    const stagedStorages = path.join(stagingDir, 'storages')
    copyTreeSync(resolvedStorages, stagedStorages)
    const manifest = collectFilesManifestSync(stagedStorages)
    if (!sameChecksums(manifest.checksums, collectFilesManifestSync(resolvedStorages).checksums)) throw new Error('归档期间存储目录发生了变化。')
    const domainVersions = Object.fromEntries(
      Object.entries(inspection.domains)
        .filter(([, detail]) => detail.status === 'ok' && detail.version !== null)
        .map(([key, detail]) => [key, detail.version]),
    )
    const meta = {
      schemaVersion: STORAGE_BACKUP_SCHEMA_VERSION,
      kind: 'v3-before-downgrade-archive',
      archivedAt: archivedDate.toISOString(),
      targetVersion: String(targetVersion || '').trim(),
      restoredFromBackupDir,
      storagesSubdir: 'storages',
      domains: domainVersions,
      files: manifest.files,
      checksums: manifest.checksums,
    }
    writeJsonAtomicSync(path.join(stagingDir, 'meta.json'), meta)
    renameWithRetrySync(stagingDir, finalDir)
    return { archiveDir: finalDir, meta }
  } catch (error) {
    try { removeTreeSync(stagingDir) } catch {}
    throw error
  }
}

function atomicReplaceDirectorySync(sourceDir, targetDir, expectedChecksums) {
  const resolvedTarget = path.resolve(targetDir)
  const parentDir = path.dirname(resolvedTarget)
  mkdirSync(parentDir, { recursive: true })
  const token = `${process.pid}-${randomBytes(4).toString('hex')}`
  const stagingDir = path.join(parentDir, `.${path.basename(resolvedTarget)}.restore-${token}`)
  const previousDir = path.join(parentDir, `.${path.basename(resolvedTarget)}.previous-${token}`)

  try {
    copyTreeSync(sourceDir, stagingDir)
    const stagedManifest = collectFilesManifestSync(stagingDir)
    if (!sameChecksums(stagedManifest.checksums, expectedChecksums)) {
      throw new Error('恢复暂存目录的 SHA-256 校验失败，已中止替换以保护原 storages/。')
    }
    let movedPrevious = false
    if (existsSync(resolvedTarget)) {
      renameWithRetrySync(resolvedTarget, previousDir)
      movedPrevious = true
    }
    try {
      renameWithRetrySync(stagingDir, resolvedTarget)
    } catch (error) {
      if (movedPrevious && existsSync(previousDir) && !existsSync(resolvedTarget)) {
        try { renameWithRetrySync(previousDir, resolvedTarget) } catch {}
      }
      throw error
    }
    if (movedPrevious) {
      try { removeTreeSync(previousDir) } catch {}
    }
  } catch (error) {
    try { removeTreeSync(stagingDir) } catch {}
    throw error
  }
}

function formatV3DomainList(v3Domains) {
  return v3Domains.map(item => `${item.file} (v${item.version})`).join('、')
}

function createStorageGuardError(message, details) {
  const error = new Error(message)
  Object.assign(error, details)
  return error
}

/**
 * 校验目标 DSH 运行时版本与当前 storages/ 的版本兼容性。
 * - targetVersion >= 0.4.0-0 或当前不含 v3 存储域：直接放行。
 * - targetVersion < 0.4.0-0 且存在 v3 存储域：
 *   - 默认（restorePre04Backup = false）：抛出清晰可操作的阻断错误并列出 3 条安全路径。
 *   - restorePre04Backup = true：先校验 pre-0.4 备份 SHA-256，再归档当前 v3 storages/ 到
 *     <backupRoot>/v3-before-downgrade-<timestamp>/，最后原子恢复 v2 storages/（不动 sessions/、data/chats/、data/）。
 */
export function assertStorageCompatibleWithRuntime({
  storagesRoot,
  backupRoot,
  targetVersion,
  restorePre04Backup = false,
  now = () => new Date(),
}) {
  const inspection = inspectStorageDomains(storagesRoot)
  if (!isDshBelow04(targetVersion) || !inspection.hasV3Domains) {
    return {
      compatible: true,
      restored: false,
      inspection,
      archivedV3Dir: null,
      restoredFromBackupDir: null,
      restoredFiles: [],
    }
  }

  const backupInfo = findLatestVerifiedPre04Backup(backupRoot)
  const v3Summary = formatV3DomainList(inspection.v3Domains)
  const v3DomainBrief = inspection.v3Domains.map(d => ({ domain: d.domain, file: d.file, version: d.version }))

  if (!restorePre04Backup) {
    const restoreOption = backupInfo.hasVerifiedBackup
      ? `显式确认从已通过 SHA-256 校验的升级前备份恢复 v2 存储（备份：${backupInfo.validBackup.backupDir}；恢复前会自动归档当前 v3 storages/，不影响 sessions/、data/chats/ 与 data/ 中的对局数据；Android 切换可传 --restore-pre-04-storage，CLI/桌面可设置 DSH_TAVERN_RESTORE_PRE_04_STORAGE=1）；`
      : '当前未找到通过 SHA-256 校验的 pre-dsh-0.4 升级前备份，无法自动恢复 v2 存储（若你有外部备份，请先归档当前 v3 storages/ 后再恢复）；'

    const message = [
      `已阻止不安全的直接降级：当前工作区/定时任务存储（${v3Summary}）已由 DSH 0.4.x 升级为 v3 格式，旧版运行时 DSH ${targetVersion}（<0.4.0-0）无法读取 v3 存储，强行启动会触发 version-mismatch 错误。`,
      '请选择以下 3 种安全方式之一：',
      '1. 保持使用 DSH 0.4.x 运行时（不改动任何存储数据）；',
      `2. ${restoreOption}`,
      '3. 在 DSH 0.4.x 中使用 .dshtransfer 导出对局存档，再在旧版 DSH 环境中导入继续游玩。',
    ].join('\n')

    throw createStorageGuardError(message, {
      code: 'STORAGE_V3_DOWNGRADE_BLOCKED',
      storageVersionMismatch: true,
      targetVersion: String(targetVersion),
      v3Domains: v3DomainBrief,
      backupAvailable: backupInfo.hasVerifiedBackup,
      latestBackupDir: backupInfo.validBackup?.backupDir || null,
      backupMeta: backupInfo.validBackup?.meta || null,
    })
  }

  if (!backupInfo.hasVerifiedBackup) {
    const invalidReasons = backupInfo.invalidBackups.length > 0
      ? `（检测到 ${backupInfo.invalidBackups.length} 份备份但校验失败：${backupInfo.invalidBackups.map(b => `${b.name}: ${b.reason}`).join('；')}）`
      : '（未找到与本次升级匹配的快照）'
    const message = [
      `无法执行降级存储恢复：目标运行时 DSH ${targetVersion} 需要 v2 存储，当前 storages/ 为 v3（${v3Summary}），但没有通过 SHA-256 校验的 pre-dsh-0.4 备份可用${invalidReasons}。`,
      '已保持当前 storages/ 原样未改动。请保持使用 DSH 0.4.x 运行时，或使用 .dshtransfer 导出对局存档后再导入旧环境。',
    ].join('\n')

    throw createStorageGuardError(message, {
      code: 'STORAGE_PRE_04_BACKUP_UNAVAILABLE',
      storageVersionMismatch: true,
      targetVersion: String(targetVersion),
      v3Domains: v3DomainBrief,
      backupAvailable: false,
      latestBackupDir: null,
      backupMeta: null,
      invalidBackups: backupInfo.invalidBackups.map(b => ({ name: b.name, backupDir: b.backupDir, reason: b.reason })),
    })
  }

  const backup = backupInfo.validBackup
  const { archiveDir } = archiveV3StoragesSync({
    storagesRoot,
    backupRoot,
    targetVersion,
    restoredFromBackupDir: backup.backupDir,
    inspection,
    now,
  })
  atomicReplaceDirectorySync(backup.storagesDir, storagesRoot, backup.meta.checksums)
  const restoredInspection = inspectStorageDomains(storagesRoot)
  if (restoredInspection.hasV3Domains) {
    throw createStorageGuardError('恢复后检测到 storages/ 仍包含 v3 存储域，请检查备份内容。', {
      code: 'STORAGE_RESTORE_VERIFICATION_FAILED',
      storageVersionMismatch: true,
      targetVersion: String(targetVersion),
      archivedV3Dir: archiveDir,
      restoredFromBackupDir: backup.backupDir,
    })
  }

  return {
    compatible: true,
    restored: true,
    inspection: restoredInspection,
    previousInspection: inspection,
    archivedV3Dir: archiveDir,
    restoredFromBackupDir: backup.backupDir,
    restoredFiles: Object.keys(backup.meta.checksums).filter(key => !key.endsWith('/')).sort(),
  }
}

// Both the installed launcher and the desktop's direct JSON backend use this
// lease. Publish a non-empty directory atomically. Only remove a stale owner's
// unique file, never a replacement owner's lock.
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}

function acquireStorageLease(root, version, join) {
  mkdirSync(root, { recursive: true })
  if (!lstatSync(root).isDirectory()) throw Error('存储备份根必须为真实目录')
  const lock = path.join(root, 'activation.lock')
  const token = join || randomBytes(16).toString('hex')
  if (!/^[0-9a-f]{32}$/.test(token)) throw Error('存储启动凭据无效')
  const owner = path.join(lock, token)
  const read = file => JSON.parse(readFileSync(file, 'utf8'))
  const busy = () => Error('酒馆存储仍由其他进程使用，请先关闭正在运行的宿主。')
  if (join) {
    const state = read(owner)
    if (state.version !== version || !alive(state.pid) || state.host) throw busy()
    writeJsonAtomicSync(owner, { ...state, host: process.pid })
  } else {
    const stage = lock + '-' + token
    mkdirSync(stage)
    try {
      writeJsonAtomicSync(path.join(stage, token), { pid: process.pid, version })
      if (existsSync(lock)) {
        if (!lstatSync(lock).isDirectory()) throw Error('存储锁目录无效')
        const previous = readdirSync(lock).find(name => /^[0-9a-f]{32}$/.test(name))
        if (previous) {
          const file = path.join(lock, previous)
          const state = read(file)
          if (alive(state.pid) || alive(state.host)) throw busy()
          for (const name of readdirSync(lock)) {
            if (name.startsWith(previous + '.tmp-')) unlinkSync(path.join(lock, name))
          }
          unlinkSync(file)
        }
        rmdirSync(lock)
      }
      renameSync(stage, lock)
    } finally { removeTreeSync(stage) }
  }
  return {
    token,
    launcherAlive: () => existsSync(owner) && alive(read(owner).pid),
    hostAlive: () => existsSync(owner) && alive(read(owner).host),
    release() {
      if (!existsSync(owner)) return
      const state = read(owner)
      if ((join && alive(state.pid)) || (!join && alive(state.host))) return
      unlinkSync(owner)
      rmdirSync(lock)
    },
  }
}

// The original directory stays intact until readiness. The journal precedes
// both renames. If recovery itself stops after putting the original back,
// the absent "original" directory tells the next recovery to leave it alone.
function activationJournal({ storagesRoot, backupRoot }) {
  const pending = path.join(backupRoot, 'activation')
  const pendingInfo = lstatSync(pending, { throwIfNoEntry: false })
  if (pendingInfo && !pendingInfo.isDirectory()) throw Error('存储事务目录无效')
  const journal = path.join(pending, 'pending.json')
  const original = path.join(pending, 'original')
  const binding = path.join(backupRoot, MIGRATION_FILE)
  const finish = () => {
    if (!existsSync(pending)) return
    const done = pending + '.finished-' + randomBytes(8).toString('hex')
    renameWithRetrySync(pending, done)
    try { removeTreeSync(done) } catch { /* committed garbage is never replayed */ }
  }
  const recover = () => {
    if (!existsSync(journal)) {
      if (existsSync(original)) throw Error('存储事务记录缺失，请保留原始目录并检查备份。')
      finish()
      return
    }
    const record = JSON.parse(readFileSync(journal, 'utf8'))
    if (typeof record.existed !== 'boolean') throw Error('存储事务记录损坏')
    if (existsSync(original)) {
      if (!lstatSync(original).isDirectory()) throw Error('原始存储目录无效')
      if (existsSync(storagesRoot)) renameWithRetrySync(storagesRoot, path.join(pending, 'failed-' + randomBytes(6).toString('hex')))
      renameWithRetrySync(original, storagesRoot)
    } else if (!record.existed) removeTreeSync(storagesRoot)
    if (record.binding) writeJsonAtomicSync(binding, record.binding)
    else removeTreeSync(binding)
    finish()
  }
  return { finish, recover, journal, original, binding }
}

// Android can restart with an interrupted host startup inside an interrupted
// runtime switch. Unwind the inner transaction first, while the host is down.
export function recoverStorageActivation(paths) {
  if (!existsSync(paths.backupRoot)) return
  const lease = acquireStorageLease(paths.backupRoot, 'recovery')
  try { activationJournal(paths).recover() } finally { lease.release() }
}

export function beginStorageActivation({ storagesRoot, backupRoot, targetVersion, restorePre04Backup = false, join }) {
  if (!parseDshSemver(targetVersion)) throw Error('无法确定 DSH 运行时版本，未启动酒馆。')
  const lease = acquireStorageLease(backupRoot, targetVersion, join)
  let tx
  try { tx = activationJournal({ storagesRoot, backupRoot }) }
  catch (error) { lease.release(); throw error }
  const { finish, recover, journal, original, binding } = tx
  let settled = false
  let checkLauncher
  const activation = {
    token: lease.token,
    release() {
      clearTimeout(checkLauncher)
      lease.release()
    },
    commit() {
      if (settled) return
      // The launcher normally commits after its external readiness probe.
      // If it dies between the host's ready event and that probe, a healthy
      // detached host must not lose subsequent writes on its next restart.
      if (join && existsSync(journal) && lease.launcherAlive()) {
        clearTimeout(checkLauncher)
        checkLauncher = setTimeout(activation.commit, 250)
        checkLauncher.unref()
        return
      }
      finish()
      settled = true
    },
    rollback() {
      if (settled || join) return
      if (lease.hostAlive()) throw Error('宿主尚未退出，保留存储恢复记录。')
      recover()
      settled = true
    },
  }
  if (join) return activation
  try { recover() } catch (error) { lease.release(); throw error }
  try {
    const info = lstatSync(storagesRoot, { throwIfNoEntry: false })
    if (info && !info.isDirectory()) throw Error('存储根必须为真实目录')
    const inspection = inspectStorageDomains(storagesRoot)
    if (inspection.corruptDomains.length) throw Error('无法确认存储版本：' + inspection.corruptDomains.map(d => d.file).join('、'))
    const upgrading = isDsh04OrLater(targetVersion) && !inspection.hasV3Domains
    const downgrading = isDshBelow04(targetVersion) && inspection.hasV3Domains
    if (downgrading && !restorePre04Backup) assertStorageCompatibleWithRuntime({ storagesRoot, backupRoot, targetVersion })
    if (upgrading || downgrading) {
      const existed = inspection.exists
      const manifest = collectFilesManifestSync(storagesRoot)
      writeJsonAtomicSync(journal, { existed, binding: readMigrationBinding(backupRoot) })
      if (existed) {
        renameWithRetrySync(storagesRoot, original)
        copyTreeSync(original, storagesRoot)
        if (!sameChecksums(manifest.checksums, collectFilesManifestSync(storagesRoot).checksums)) throw Error('存储工作副本校验失败')
      }
      if (upgrading) {
        const backup = backupPre04Storages({ storagesRoot, backupRoot, toVersion: targetVersion })
        // A fresh installation cannot borrow a snapshot left by an older profile.
        if (!backup.backupDir) writeJsonAtomicSync(binding, { name: 'none', digest: 'none' })
      } else {
        assertStorageCompatibleWithRuntime({ storagesRoot, backupRoot, targetVersion, restorePre04Backup })
      }
    }
    return activation
  } catch (error) {
    try { activation.rollback() } finally { lease.release() }
    throw error
  }
}
