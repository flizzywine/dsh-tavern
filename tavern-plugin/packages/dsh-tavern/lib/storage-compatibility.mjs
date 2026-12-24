import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  statSync,
  symlinkSync,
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
const MIGRATION_RECORD = 'active-dsh-0.4-migration.json'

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

export function defaultStoragePaths(dshHome, profile = 'tavern') {
  const profileDataRoot = path.join(path.resolve(dshHome), 'profile-data', profile)
  return {
    storagesRoot: path.join(profileDataRoot, 'storages'),
    backupRoot: path.join(profileDataRoot, 'storages-backups'),
  }
}

// Installers and launchers which do not own a storage transaction may open
// compatible data. Changing its on-disk format is reserved for a stopped,
// journalled runtime switch.
export function guardStorageActivation({ storagesRoot, backupRoot, targetVersion, preparedUpgrade = false }) {
  const inspection = inspectStorageDomains(storagesRoot)
  let root
  try { root = lstatSync(storagesRoot) } catch (error) {
    if (error.code === 'ENOENT') return inspection
    throw error
  }
  if (!root.isDirectory()) throw new Error('存储根目录不是普通目录，已阻止启动。')
  if (!readdirSync(storagesRoot).length) return inspection
  if (!parseDshSemver(targetVersion) || inspection.corruptDomains.length) {
    throw new Error('无法核实运行时或存储版本，已阻止启动。')
  }
  if (isDshBelow04(targetVersion)) {
    return assertStorageCompatibleWithRuntime({ storagesRoot, backupRoot, targetVersion }).inspection
  }
  if (inspection.hasPre04Domains || !inspection.hasV3Domains) {
    const backup = findMigrationBackup(backupRoot)
    const knownMigration = backup && (inspection.hasV3Domains
      ? inspection.pre04Domains.every(domain => backup.meta.checksums[domain.file] === domain.sha256)
      : preparedUpgrade && matchesStorageTree(collectFilesManifestSync(storagesRoot), backup.meta))
    if (!knownMigration) {
      const explanation = inspection.hasPre04Domains
        ? '此启动入口无法安全迁移现有存储。'
        : '现有存储缺少可核实格式的工作区与定时任务数据，无法安全升级。'
      throw createStorageGuardError(explanation + ' 请保留原运行时，或通过 .dshtransfer 移入新环境。', {
        code: 'STORAGE_UPGRADE_REQUIRES_TRANSACTION', storageVersionMismatch: true, targetVersion,
      })
    }
  }
  return inspection
}

function sha256Buffer(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function targetStatSync(filePath) {
  try { return statSync(filePath) } catch { return undefined }
}

// Libuv-only recursive copy/remove/rename: avoids Node native cpSync/rmSync bugs
// on non-ASCII Windows paths and retries brief Windows EBUSY/EPERM locks.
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
  if (info.isSymbolicLink()) {
    const linkTarget = readlinkSync(from)
    mkdirSync(path.dirname(to), { recursive: true })
    if (process.platform !== 'win32') symlinkSync(linkTarget, to)
    else if (targetStatSync(path.resolve(path.dirname(from), linkTarget))?.isFile()) symlinkSync(linkTarget, to, 'file')
    else if (path.isAbsolute(linkTarget)) symlinkSync(linkTarget, to, 'junction')
    else {
      try { symlinkSync(linkTarget, to, 'dir') } catch (error) {
        if (error?.code !== 'EPERM') throw error
        symlinkSync(path.resolve(path.dirname(to), linkTarget), to, 'junction')
      }
    }
    return
  }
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
    writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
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
  const directories = []
  if (!rootDir || !existsSync(rootDir)) return { files, checksums, directories }
  const rootAbs = path.resolve(rootDir)
  if (!lstatSync(rootAbs).isDirectory()) throw new Error('存储根目录不是普通目录：' + rootAbs)

  function visit(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const info = lstatSync(fullPath)
      const relPosix = path.relative(rootAbs, fullPath).split(path.sep).join('/')
      if (info.isDirectory()) {
        directories.push(relPosix)
        visit(fullPath)
        continue
      }
      if (!info.isFile()) throw new Error('存储备份不能包含链接或特殊文件：' + relPosix)
      const content = readFileSync(fullPath)
      const sha256 = sha256Buffer(content)
      files[relPosix] = { sha256, size: content.length }
      checksums[relPosix] = sha256
    }
  }

  visit(rootAbs)
  return { files, checksums, directories: directories.sort() }
}

function matchesStorageTree(manifest, expected) {
  return sameChecksums(manifest.checksums, expected.checksums)
    && JSON.stringify(manifest.directories) === JSON.stringify(expected.directories)
}

function sameChecksums(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keysA = Object.keys(a).sort()
  const keysB = Object.keys(b).sort()
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]
    if (key !== keysB[i]) return false
    if (a[key] !== b[key]) return false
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
  let meta
  try {
    if (!lstatSync(resolvedDir).isDirectory() || !lstatSync(metaPath).isFile()) {
      return { valid: false, backupDir: resolvedDir, name, reason: '备份目录或清单不是普通文件类型' }
    }
    meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    return { valid: false, backupDir: resolvedDir, name, reason: `meta.json 无法解析：${error?.message || error}` }
  }
  if (!meta || meta.schemaVersion !== STORAGE_BACKUP_SCHEMA_VERSION || meta.kind !== 'pre-dsh-0.4-storage-backup') {
    return { valid: false, backupDir: resolvedDir, name, reason: 'meta.json 标识不匹配' }
  }
  const storagesDir = path.join(resolvedDir, 'storages')
  if (meta.storagesSubdir !== 'storages') {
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
    if (!matchesStorageTree(collectFilesManifestSync(storagesDir), meta)) {
      return { valid: false, backupDir: resolvedDir, name, reason: '备份文件树或 SHA-256 校验失败' }
    }
  } catch (error) {
    return { valid: false, backupDir: resolvedDir, name, reason: error.message }
  }
  const inspection = inspectStorageDomains(storagesDir)
  if (inspection.hasV3Domains) {
    return { valid: false, backupDir: resolvedDir, name, reason: '备份内包含 v3+ 存储域，不能作为 pre-0.4 恢复源' }
  }
  if (!inspection.hasPre04Domains || inspection.corruptDomains.length) {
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
  const invalidBackups = inspected.filter(item => !item.valid)
  return {
    hasVerifiedBackup: validBackups.length > 0,
    validBackup: validBackups[0] || null,
    validBackups,
    invalidBackups,
  }
}

/**
 * 跨入 DSH >= 0.4.0-0 前，若当前 storages 仍为 v2（<=2），将完整 storages/
 * 持久备份至 <backupRoot>/pre-dsh-0.4-<timestamp>/ 并写入 meta.json 与 SHA-256。
 * 若已存在内容完全一致且通过校验的备份，幂等复用不重复创建。
 */
export function findMigrationBackup(backupRoot) {
  try {
    const record = JSON.parse(readFileSync(path.join(backupRoot, MIGRATION_RECORD), 'utf8'))
    const name = record.backup
    if (typeof name !== 'string' || !name.startsWith(PRE_04_BACKUP_PREFIX) || path.basename(name) !== name) return null
    const backup = verifyPre04Backup(path.join(backupRoot, name))
    return backup.valid ? backup : null
  } catch {
    return null
  }
}

function recordMigrationBackup(backupRoot, backupDir) {
  writeJsonAtomicSync(path.join(backupRoot, MIGRATION_RECORD), { backup: backupDir ? path.basename(backupDir) : null })
}

export function backupPre04Storages({ storagesRoot, backupRoot, fromVersion = '', toVersion = '', now = () => new Date() }) {
  const inspection = inspectStorageDomains(storagesRoot)
  if (!isDsh04OrLater(toVersion)) {
    return { backedUp: false, reused: false, skipped: true, reason: 'target-below-0.4', backupDir: null, meta: null, inspection }
  }
  const normalizedFrom = String(fromVersion || '').trim()
  if (normalizedFrom && isDsh04OrLater(normalizedFrom)) {
    return { backedUp: false, reused: false, skipped: true, reason: 'already-0.4', backupDir: null, meta: null, inspection }
  }
  if (inspection.corruptDomains.length) throw new Error('工作区或定时任务存储损坏，已阻止升级。')
  if (!inspection.exists || !inspection.hasPre04Domains) {
    if (!inspection.hasV3Domains && backupRoot) recordMigrationBackup(backupRoot, null)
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
    if (matchesStorageTree(currentManifest, candidate.meta)) {
      recordMigrationBackup(resolvedBackupRoot, candidate.backupDir)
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
    if (!matchesStorageTree(copiedManifest, currentManifest)
      || !matchesStorageTree(collectFilesManifestSync(resolvedStorages), currentManifest)) {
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
      directories: copiedManifest.directories,
    }
    writeJsonAtomicSync(path.join(stagingDir, 'meta.json'), meta)
    const verified = verifyPre04Backup(stagingDir)
    if (!verified.valid) {
      throw new Error(`新创建的 pre-dsh-0.4 备份未通过自检：${verified.reason}`)
    }
    renameWithRetrySync(stagingDir, finalDir)
    recordMigrationBackup(resolvedBackupRoot, finalDir)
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
    const before = collectFilesManifestSync(resolvedStorages)
    copyTreeSync(resolvedStorages, stagedStorages)
    const manifest = collectFilesManifestSync(stagedStorages)
    if (!matchesStorageTree(manifest, before) || !matchesStorageTree(collectFilesManifestSync(resolvedStorages), before)) {
      throw new Error('归档期间 storages/ 内容发生变化，已中止恢复。')
    }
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
      directories: manifest.directories,
    }
    writeJsonAtomicSync(path.join(stagingDir, 'meta.json'), meta)
    renameWithRetrySync(stagingDir, finalDir)
    return { archiveDir: finalDir, meta }
  } catch (error) {
    try { removeTreeSync(stagingDir) } catch {}
    throw error
  }
}

function atomicReplaceDirectorySync(sourceDir, targetDir, expectedManifest) {
  const resolvedTarget = path.resolve(targetDir)
  const parentDir = path.dirname(resolvedTarget)
  mkdirSync(parentDir, { recursive: true })
  const token = `${process.pid}-${randomBytes(4).toString('hex')}`
  const stagingDir = path.join(parentDir, `.${path.basename(resolvedTarget)}.restore-${token}`)
  const previousDir = path.join(parentDir, `.${path.basename(resolvedTarget)}.previous-${token}`)

  try {
    copyTreeSync(sourceDir, stagingDir)
    const stagedManifest = collectFilesManifestSync(stagingDir)
    if (!matchesStorageTree(stagedManifest, expectedManifest)) {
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
  checkOnly = false,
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

  const validBackup = findMigrationBackup(backupRoot)
  const backupInfo = { hasVerifiedBackup: Boolean(validBackup), validBackup }
  const v3Summary = formatV3DomainList(inspection.v3Domains)
  const v3DomainBrief = inspection.v3Domains.map(d => ({ domain: d.domain, file: d.file, version: d.version }))

  if (!restorePre04Backup) {
    const restoreOption = backupInfo.hasVerifiedBackup
      ? `在支持存储恢复的 Android 运行环境切换中，显式确认从已校验的本次升级备份恢复 v2（备份：${backupInfo.validBackup.backupDir}；恢复前会归档当前 v3 storages/）；`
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
    const invalidReasons = '（未找到与本次升级关联且通过校验的备份）'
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
    })
  }

  const backup = backupInfo.validBackup
  if (checkOnly) return { compatible: true, restored: false, inspection }
  const { archiveDir } = archiveV3StoragesSync({
    storagesRoot,
    backupRoot,
    targetVersion,
    restoredFromBackupDir: backup.backupDir,
    inspection,
    now,
  })
  atomicReplaceDirectorySync(backup.storagesDir, storagesRoot, backup.meta)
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
    restoredFiles: Object.keys(backup.meta.checksums).sort(),
  }
}
