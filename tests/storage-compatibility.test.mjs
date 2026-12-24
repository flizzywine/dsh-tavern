import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { EventEmitter, once } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'
import YAML from 'yaml'
import {
  PRE_04_BACKUP_PREFIX,
  V3_ARCHIVE_PREFIX,
  assertStorageCompatibleWithRuntime,
  backupPre04Storages,
  beginStorageActivation,
  defaultStoragePaths,
  findLatestVerifiedPre04Backup,
  inspectStorageDomains,
  isDsh04OrLater,
  isDshBelow04,
  isRestorePre04StorageEnabled,
  verifyPre04Backup,
} from '../bin/storage-compatibility.mjs'
import { guardProfileStorageForDshVersion } from '../bin/profile-installation.mjs'
import { detectRuntimeDshVersion, guardServiceStorageForDshVersion } from '../bin/service-lifecycle.mjs'
import { ensureCredentialsYamlWithMarker } from '../android/native/apk-upgrade-smoke.mjs'

const TOOL = fileURLToPath(new URL('../android/native/shims/source-update.mjs', import.meta.url))
const REPO = fileURLToPath(new URL('..', import.meta.url))

async function put(file, content = '') {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
}

function unitJson(name, version, tables = {}) {
  return `${JSON.stringify({ unit: { name, version }, global: { initialized: true }, tables }, null, 2)}\n`
}

function normalizeLink(value) {
  return String(value || '').replace(/\\/g, '/')
}

function runToolRaw(root, ...args) {
  const proc = spawnSync(process.execPath, [TOOL, ...args, '--root', root], { encoding: 'utf8', windowsHide: true })
  const out = `${proc.stdout || ''}\n${proc.stderr || ''}`
  const line = (proc.stdout || '').trim().split('\n').filter(l => l.startsWith('RESULT ')).pop()
  return {
    status: proc.status,
    stdout: proc.stdout || '',
    stderr: proc.stderr || '',
    result: line ? JSON.parse(line.slice(7)) : null,
    out,
  }
}

function runTool(root, ...args) {
  const out = execFileSync(process.execPath, [TOOL, ...args, '--root', root], { encoding: 'utf8', windowsHide: true })
  const line = out.trim().split('\n').filter(l => l.startsWith('RESULT ')).pop()
  assert.ok(line, `工具未输出 RESULT：\n${out}`)
  return JSON.parse(line.slice(7))
}

async function makeFakeDshRuntime(runtimeDir, version) {
  const dshDir = path.join(runtimeDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh')
  await put(path.join(dshDir, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh',
    version,
    bin: { dsh: 'lib/bin.js' },
  }, null, 2))
  await put(path.join(dshDir, 'lib', 'bin.js'), `#!/usr/bin/env node\nconsole.log(${JSON.stringify(version)})\n`)
  await mkdir(path.join(runtimeDir, 'bin'), { recursive: true })
  const binLink = path.join(runtimeDir, 'bin', 'dsh')
  await symlink('../lib/node_modules/@deepseek-ai/dsh/lib/bin.js', binLink)
}

async function makeAndroidRoot(t, {
  bundledVersion = '0.2.2-rc.5',
  extraRuntimes = ['0.3.0-rc.2', '0.4.0-alpha.1'],
  activeVersion = bundledVersion,
  belowDshVersion = '0.5.0',
  withStorages = true,
  workspaceVersion = 2,
  scheduleVersion = 2,
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'storage-compat-android-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  const compatDoc = JSON.parse(await readFile(path.join(REPO, 'config', 'dsh-compatibility.json'), 'utf8'))
  compatDoc.belowDshVersion = belowDshVersion
  await put(path.join(root, 'src', 'config', 'dsh-compatibility.json'), JSON.stringify(compatDoc, null, 2))
  await put(path.join(root, 'src', '.native-source.json'), JSON.stringify({
    revision: '1'.repeat(40), sequence: 100, version: '3.9.0', fingerprint: 'fp-src-v1', branch: 'main', from: 'apk',
  }))
  await put(path.join(root, 'home', '.dsh-tavern', 'settings.yaml'), 'theme: warm\n')
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'cordis.patch.yml'), 'user-model: deepseek\n')
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'package.json'), JSON.stringify({
    name: 'dsh-profile-tavern', dshTavern: { dshVersion: activeVersion },
  }))
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'pnpm-lock.yaml'), `lock: ${activeVersion}\n`)
  await put(path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules', 'dsh-better-sidebar', 'package.json'),
    JSON.stringify({ name: 'dsh-better-sidebar', version: '0.35.1' }))
  await put(path.join(root, 'src', 'tavern-plugin', 'node_modules', '.dsh-host-deps.json'),
    JSON.stringify({ version: 1, fingerprint: 'host-fp-old' }))

  // 用户会话与对局数据：任何存储恢复/回滚都绝不能改动它们。
  const profileData = path.join(root, 'home', '.dsh-tavern', 'profile-data', 'tavern')
  await put(path.join(profileData, 'sessions', 'sess-1', 'session.jsonl'), '{"type":"session","id":"sess-1"}\n')
  await put(path.join(profileData, 'data', 'chats', 'chat-1.json'), '{"id":"chat-1","turns":5}\n')
  await put(path.join(profileData, 'data', 'index.json'), '{"chats":["chat-1"]}\n')

  if (withStorages) {
    const storages = path.join(profileData, 'storages')
    if (workspaceVersion !== null) {
      await put(path.join(storages, 'workspace.json'), unitJson('workspace', workspaceVersion, {
        workspaces: { ws1: { id: 'ws1', label: `ws-v${workspaceVersion}` } },
      }))
    }
    if (scheduleVersion !== null) {
      await put(path.join(storages, 'schedule.json'), unitJson('schedule', scheduleVersion, {
        tasks: { t1: { id: 't1', tag: `sched-v${scheduleVersion}` } },
      }))
    }
  }

  for (const ver of new Set([bundledVersion, activeVersion, ...extraRuntimes])) {
    const slotDir = path.join(root, 'runtimes', ver)
    await makeFakeDshRuntime(path.join(slotDir, 'runtime'), ver)
    await put(path.join(slotDir, '.runtime-meta.json'), JSON.stringify({
      id: ver, version: ver, label: `DSH ${ver}`, channel: ver.includes('-') ? 'preview' : 'stable', from: ver === bundledVersion ? 'apk' : 'download',
    }))
  }
  await put(path.join(root, 'active-runtime.json'), JSON.stringify({ active: activeVersion, bundled: bundledVersion }))
  await symlink(`../../runtimes/${activeVersion}/runtime`, path.join(root, 'home', '.dsh-tavern', 'runtime'))

  return { root, profileData }
}

test('prerelease 边界判定：0.4.0-alpha.1 与 0.4.0-0 均视为 >=0.4.0-0，0.3.x 视为 <0.4.0-0', () => {
  for (const ver of ['0.4.0-0', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0', '0.4.1-beta.2', '0.5.0-alpha.1', '1.0.0']) {
    assert.equal(isDsh04OrLater(ver), true, `${ver} 应判定为 >=0.4.0-0`)
    assert.equal(isDshBelow04(ver), false, `${ver} 不应判定为 <0.4.0-0`)
  }
  for (const ver of ['0.2.0-rc.2', '0.2.2-rc.5', '0.3.0-rc.1', '0.3.0-rc.4', '0.3.99']) {
    assert.equal(isDsh04OrLater(ver), false, `${ver} 不应判定为 >=0.4.0-0`)
    assert.equal(isDshBelow04(ver), true, `${ver} 应判定为 <0.4.0-0`)
  }
  for (const invalid of ['', null, undefined, 'not-a-version']) {
    assert.equal(isDsh04OrLater(invalid), false)
    assert.equal(isDshBelow04(invalid), false)
  }
  assert.equal(isRestorePre04StorageEnabled({ DSH_TAVERN_RESTORE_PRE_04_STORAGE: '1' }), true)
  assert.equal(isRestorePre04StorageEnabled({ DSH_TAVERN_RESTORE_PRE_04_STORAGE: 'true' }), true)
  assert.equal(isRestorePre04StorageEnabled({ DSH_TAVERN_RESTORE_PRE_04_STORAGE: '0' }), false)
  assert.equal(isRestorePre04StorageEnabled({}), false)
})

test('inspectStorageDomains 正确识别 v2/v3、缺失文件、损坏文件、SQLite 文件，不误判 session_projcache', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inspect-storage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  // 1) 目录不存在
  const missing = inspectStorageDomains(path.join(dir, 'absent'))
  assert.equal(missing.exists, false)
  assert.equal(missing.hasV3Domains, false)
  assert.equal(missing.hasPre04Domains, false)
  assert.equal(missing.domains.workspace.status, 'missing')
  assert.equal(missing.domains.schedule.status, 'missing')

  // 2) v2 + session_projcache(v7) + sqlite 文件
  const storages = path.join(dir, 'storages')
  await put(path.join(storages, 'workspace.json'), unitJson('workspace', 2))
  await put(path.join(storages, 'schedule.json'), unitJson('schedule', 1))
  await put(path.join(storages, 'session_projcache', 'sessions', 's1.json'), JSON.stringify({ version: 7, record: {} }))
  await put(path.join(storages, 'cache.sqlite'), 'sqlite-bytes')

  const v2 = inspectStorageDomains(storages)
  assert.equal(v2.exists, true)
  assert.equal(v2.hasV3Domains, false, 'session_projcache v7 不应误判为核心 v3 域')
  assert.equal(v2.hasPre04Domains, true)
  assert.equal(v2.domains.workspace.version, 2)
  assert.equal(v2.domains.schedule.version, 1)
  assert.deepEqual(v2.sqliteFiles, ['cache.sqlite'])
  assert.equal(v2.maxTrackedVersion, 2)

  // 3) 仅 schedule.json 为 v3，workspace.json 损坏
  await put(path.join(storages, 'workspace.json'), '{broken json')
  await put(path.join(storages, 'schedule.json'), unitJson('schedule', 3))
  const mixed = inspectStorageDomains(storages)
  assert.equal(mixed.hasV3Domains, true)
  assert.equal(mixed.v3Domains.length, 1)
  assert.equal(mixed.v3Domains[0].domain, 'schedule')
  assert.equal(mixed.domains.workspace.status, 'corrupt')
  assert.equal(mixed.corruptDomains.length, 1)

  // 4) 兼容简化顶层 version 字段
  await put(path.join(storages, 'workspace.json'), JSON.stringify({ version: 3 }))
  const topLevel = inspectStorageDomains(storages)
  assert.equal(topLevel.domains.workspace.version, 3)
  assert.equal(topLevel.v3Domains.length, 2)
})

test('backupPre04Storages 在跨入 0.4.0-alpha.1 时持久化备份含 SHA-256，支持幂等复用并检测篡改', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'backup-pre04-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storagesRoot = path.join(dir, 'storages')
  const backupRoot = path.join(dir, 'storages-backups')
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 2, { workspaces: { a: { id: 'a' } } }))
  await put(path.join(storagesRoot, 'schedule.json'), unitJson('schedule', 2, { tasks: {} }))
  await put(path.join(storagesRoot, 'extra', 'note.json'), '{"ok":true}\n')

  // 目标 <0.4.0-0 时不备份
  const skipLow = backupPre04Storages({ storagesRoot, backupRoot, fromVersion: '0.2.2-rc.5', toVersion: '0.3.0-rc.4' })
  assert.equal(skipLow.backedUp, false)
  assert.equal(skipLow.reason, 'target-below-0.4')

  // 已是 >=0.4.0-0 时不备份
  const skipSame = backupPre04Storages({ storagesRoot, backupRoot, fromVersion: '0.4.0-alpha.1', toVersion: '0.4.0' })
  assert.equal(skipSame.backedUp, false)
  assert.equal(skipSame.reason, 'already-0.4')

  // 首次跨入 0.4.0-alpha.1：创建完整备份 + meta.json
  const first = backupPre04Storages({
    storagesRoot,
    backupRoot,
    fromVersion: '0.3.0-rc.4',
    toVersion: '0.4.0-alpha.1',
    now: new Date('2026-12-24T10:00:00.000Z'),
  })
  assert.equal(first.backedUp, true)
  assert.equal(first.reused, false)
  assert.ok(path.basename(first.backupDir).startsWith(PRE_04_BACKUP_PREFIX))
  assert.equal(first.meta.fromVersion, '0.3.0-rc.4')
  assert.equal(first.meta.toVersion, '0.4.0-alpha.1')
  assert.deepEqual(first.meta.domains, { workspace: 2, schedule: 2 })
  assert.match(first.meta.checksums['workspace.json'], /^[0-9a-f]{64}$/)
  assert.match(first.meta.checksums['schedule.json'], /^[0-9a-f]{64}$/)
  assert.match(first.meta.checksums['extra/note.json'], /^[0-9a-f]{64}$/)
  assert.equal(verifyPre04Backup(first.backupDir).valid, true)

  // 幂等复用：相同内容不重复落盘
  const second = backupPre04Storages({
    storagesRoot,
    backupRoot,
    fromVersion: '0.3.0-rc.4',
    toVersion: '0.4.0-alpha.1',
    now: new Date('2026-12-24T10:01:00.000Z'),
  })
  assert.equal(second.backedUp, false)
  assert.equal(second.reused, true)
  assert.equal(second.backupDir, first.backupDir)
  assert.equal(readdirSync(backupRoot).filter(n => n.startsWith(PRE_04_BACKUP_PREFIX)).length, 1)

  // 篡改旧备份文件后 SHA-256 校验失败，再次调用会新建完整备份
  await writeFile(path.join(first.backupDir, 'storages', 'workspace.json'), '{"tampered":true}\n')
  const tampered = verifyPre04Backup(first.backupDir)
  assert.equal(tampered.valid, false)
  assert.match(tampered.reason, /SHA-256/)

  const third = backupPre04Storages({
    storagesRoot,
    backupRoot,
    fromVersion: '0.3.0-rc.4',
    toVersion: '0.4.0-alpha.1',
    now: new Date('2026-12-24T10:02:00.000Z'),
  })
  assert.equal(third.backedUp, true)
  assert.notEqual(third.backupDir, first.backupDir)
  assert.equal(findLatestVerifiedPre04Backup(backupRoot).validBackup.backupDir, third.backupDir)

  // 若 storages 已经升至 v3，拒绝创建 pre-dsh-0.4 备份
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  const skipV3 = backupPre04Storages({ storagesRoot, backupRoot, fromVersion: '', toVersion: '0.4.0' })
  assert.equal(skipV3.backedUp, false)
  assert.equal(skipV3.reason, 'already-v3')
})

test('assertStorageCompatibleWithRuntime 默认阻断 v3 降级并列明 3 条安全路径；显式恢复先归档 v3 再原子恢复 v2 且不动 sessions/data', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'downgrade-guard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const profileData = path.join(dir, 'profile-data', 'tavern')
  const { storagesRoot, backupRoot } = defaultStoragePaths(dir)

  await put(path.join(profileData, 'sessions', 's1', 'session.jsonl'), 'session-data\n')
  await put(path.join(profileData, 'data', 'chats', 'c1.json'), 'chat-data\n')
  await put(path.join(profileData, 'data', 'index.json'), 'index-data\n')
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 2, { workspaces: { ws: { id: 'ws', v: 2 } } }))

  // 先生成升级前 v2 备份
  const preBackup = backupPre04Storages({
    storagesRoot,
    backupRoot,
    fromVersion: '0.3.0-rc.4',
    toVersion: '0.4.0-alpha.1',
    now: new Date('2026-12-24T11:00:00.000Z'),
  })
  assert.equal(preBackup.backedUp, true)

  // 模拟 DSH 0.4.0-alpha.1 升级 workspace.json 至 v3 并新建 v3 schedule.json
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3, { workspaces: { ws: { id: 'ws', v: 3 } } }))
  await put(path.join(storagesRoot, 'schedule.json'), unitJson('schedule', 3, { tasks: { job1: { id: 'job1' } } }))

  // 0.4.0-alpha.1 自身兼容 v3
  const ok04 = assertStorageCompatibleWithRuntime({ storagesRoot, backupRoot, targetVersion: '0.4.0-alpha.1' })
  assert.equal(ok04.compatible, true)
  assert.equal(ok04.restored, false)

  // 默认直接降级到 0.3.0-rc.4 被阻断，错误信息清晰列出 3 条安全选项
  assert.throws(
    () => assertStorageCompatibleWithRuntime({ storagesRoot, backupRoot, targetVersion: '0.3.0-rc.4' }),
    error => {
      assert.equal(error.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
      assert.equal(error.storageVersionMismatch, true)
      assert.equal(error.backupAvailable, true)
      assert.equal(error.latestBackupDir, preBackup.backupDir)
      assert.match(error.message, /version-mismatch/)
      assert.match(error.message, /0\.4\.x/)
      assert.match(error.message, /归档当前 v3/)
      assert.match(error.message, /\.dshtransfer/)
      return true
    },
  )
  // 阻断后 storages 仍是 v3，未受任何改动
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)

  // 显式确认恢复：先归档 v3，再原子恢复 v2
  const restored = assertStorageCompatibleWithRuntime({
    storagesRoot,
    backupRoot,
    targetVersion: '0.3.0-rc.4',
    restorePre04Backup: true,
    now: new Date('2026-12-24T11:05:00.000Z'),
  })
  assert.equal(restored.compatible, true)
  assert.equal(restored.restored, true)
  assert.ok(path.basename(restored.archivedV3Dir).startsWith(V3_ARCHIVE_PREFIX))
  assert.equal(restored.restoredFromBackupDir, preBackup.backupDir)

  // 当前 storages 已恢复为 v2，且 0.4 新建的 v3 schedule.json 不再残留在 storages/
  const afterRestore = inspectStorageDomains(storagesRoot)
  assert.equal(afterRestore.hasV3Domains, false)
  assert.equal(afterRestore.domains.workspace.version, 2)
  assert.equal(afterRestore.domains.schedule.exists, false)

  // 归档目录中完整保留了原 v3 workspace.json 与 schedule.json
  const archivedCheck = inspectStorageDomains(path.join(restored.archivedV3Dir, 'storages'))
  assert.equal(archivedCheck.domains.workspace.version, 3)
  assert.equal(archivedCheck.domains.schedule.version, 3)

  // sessions/、data/chats/、data/ 完全未受影响
  assert.equal(await readFile(path.join(profileData, 'sessions', 's1', 'session.jsonl'), 'utf8'), 'session-data\n')
  assert.equal(await readFile(path.join(profileData, 'data', 'chats', 'c1.json'), 'utf8'), 'chat-data\n')
  assert.equal(await readFile(path.join(profileData, 'data', 'index.json'), 'utf8'), 'index-data\n')

  // 无可用校验通过备份时，即使 restorePre04Backup=true 也拒绝恢复且不动 v3
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  await writeFile(path.join(preBackup.backupDir, 'storages', 'workspace.json'), '{"corrupted":true}\n')
  assert.throws(
    () => assertStorageCompatibleWithRuntime({
      storagesRoot,
      backupRoot,
      targetVersion: '0.2.2-rc.5',
      restorePre04Backup: true,
    }),
    error => error.code === 'STORAGE_PRE_04_BACKUP_UNAVAILABLE' && error.backupAvailable === false,
  )
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
})

test('source-update.mjs：跨入 0.4.0-alpha.1 持久化备份且 commit 不删除；切换失败原子回滚 storages/', async (t) => {
  const { root, profileData } = await makeAndroidRoot(t, {
    bundledVersion: '0.2.2-rc.5',
    activeVersion: '0.3.0-rc.2',
    extraRuntimes: ['0.3.0-rc.2', '0.4.0-alpha.1'],
    workspaceVersion: 2,
    scheduleVersion: 2,
  })
  const storagesRoot = path.join(profileData, 'storages')
  const backupsRoot = path.join(profileData, 'storages-backups')

  // 1) 从 0.3.0-rc.2 切到 0.4.0-alpha.1：同时写入 runtime-switch-backup 与持久化 pre-dsh-0.4-* 备份
  const prep1 = runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  assert.equal(prep1.kind, 'runtime-switch-prepared')
  assert.equal(prep1.target, '0.4.0-alpha.1')
  assert.ok(prep1.pre04StorageBackup)
  assert.equal(prep1.pre04StorageBackupCreated, true)
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup', 'home', '.dsh-tavern', 'profile-data', 'tavern', 'storages', 'workspace.json')), true)

  // 模拟 0.4.0-alpha.1 首次启动半途把 workspace.json 升至 v3 并写入额外文件后崩溃
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  await put(path.join(storagesRoot, 'new-04-only.json'), '{"v":3}\n')

  // 2) runtime-rollback 原子还原 storages/ 至 v2，且清理 0.4 新增文件
  const rb = runTool(root, 'runtime-rollback')
  assert.equal(rb.kind, 'runtime-rolled-back')
  assert.equal(rb.active, '0.3.0-rc.2')
  assert.ok(rb.restored.includes('home/.dsh-tavern/profile-data/tavern/storages'))
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  assert.equal(existsSync(path.join(storagesRoot, 'new-04-only.json')), false)
  assert.equal(normalizeLink(await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))), '../../runtimes/0.3.0-rc.2/runtime')
  assert.equal(await readFile(path.join(profileData, 'data', 'chats', 'chat-1.json'), 'utf8'), '{"id":"chat-1","turns":5}\n')

  // 3) 再次切到 0.4.0-alpha.1（幂等复用已有 pre-dsh-0.4 备份），升级为 v3 并 commit：pre-dsh-0.4 备份必须保留
  const prep2 = runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  assert.equal(prep2.pre04StorageBackupReused, true)
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  await put(path.join(storagesRoot, 'schedule.json'), unitJson('schedule', 3))

  const committed = runTool(root, 'runtime-commit')
  assert.equal(committed.kind, 'runtime-committed')
  assert.equal(committed.active, '0.4.0-alpha.1')
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup')), false)
  assert.equal(findLatestVerifiedPre04Backup(backupsRoot).hasVerifiedBackup, true, 'runtimeCommit 不得删除 pre-dsh-0.4 备份')
})

test('source-update.mjs：切换前无 storages/ 时，0.4 失败回滚会清理半途新建的 v3 storages/', async (t) => {
  const { root, profileData } = await makeAndroidRoot(t, {
    bundledVersion: '0.2.2-rc.5',
    activeVersion: '0.3.0-rc.2',
    extraRuntimes: ['0.3.0-rc.2', '0.4.0-alpha.1'],
    withStorages: false,
  })
  const storagesRoot = path.join(profileData, 'storages')
  assert.equal(existsSync(storagesRoot), false)

  runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  assert.equal(existsSync(storagesRoot), true)

  runTool(root, 'runtime-rollback')
  assert.equal(existsSync(storagesRoot), false, '回滚应移除切换前不存在的半途 v3 storages/')
})

test('source-update.mjs：v3 下直接降级被阻断且零副作用；显式 --restore-pre-04-storage 归档 v3 并恢复 v2', async (t) => {
  const { root, profileData } = await makeAndroidRoot(t, {
    bundledVersion: '0.2.2-rc.5',
    activeVersion: '0.3.0-rc.2',
    extraRuntimes: ['0.3.0-rc.2', '0.4.0-alpha.1'],
    workspaceVersion: 2,
    scheduleVersion: 2,
  })
  const storagesRoot = path.join(profileData, 'storages')
  const backupsRoot = path.join(profileData, 'storages-backups')

  // 先正常升级到 0.4.0-alpha.1 并提交（留下 verified pre-dsh-0.4 备份，然后存储升到 v3）
  runTool(root, 'runtime-switch-prepare', '--id', '0.4.0-alpha.1', '--node-version', '24.24.0')
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3, { workspaces: { ws1: { id: 'ws1', label: 'ws-v3' } } }))
  await put(path.join(storagesRoot, 'schedule.json'), unitJson('schedule', 3))
  runTool(root, 'runtime-commit')

  // 1) 未带 --restore-pre-04-storage 直接切回 0.3.0-rc.2：失败且返回结构化原因 + 备份可用状态，不改动活动运行时
  const blocked = runToolRaw(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0')
  assert.notEqual(blocked.status, 0)
  assert.equal(blocked.result?.kind, 'error')
  assert.equal(blocked.result?.code, 'STORAGE_V3_DOWNGRADE_BLOCKED')
  assert.equal(blocked.result?.storageVersionMismatch, true)
  assert.equal(blocked.result?.backupAvailable, true)
  assert.ok(blocked.result?.latestBackupDir)
  assert.equal(blocked.result?.v3Domains?.length, 2)
  assert.equal(normalizeLink(await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))), '../../runtimes/0.4.0-alpha.1/runtime')
  assert.equal(JSON.parse(await readFile(path.join(root, 'active-runtime.json'), 'utf8')).active, '0.4.0-alpha.1')
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup')), false)
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)

  // 2) 带 --restore-pre-04-storage 显式降级：先归档 v3 再原子恢复 v2，sessions/data 原样保留
  const allowed = runTool(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0', '--restore-pre-04-storage')
  assert.equal(allowed.kind, 'runtime-switch-prepared')
  assert.equal(allowed.target, '0.3.0-rc.2')
  assert.equal(allowed.restoredPre04Storage, true)
  assert.ok(path.basename(allowed.archivedV3Dir).startsWith(V3_ARCHIVE_PREFIX))
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  assert.equal(inspectStorageDomains(path.join(allowed.archivedV3Dir, 'storages')).domains.workspace.version, 3)
  assert.equal(await readFile(path.join(profileData, 'sessions', 'sess-1', 'session.jsonl'), 'utf8'), '{"type":"session","id":"sess-1"}\n')
  assert.equal(await readFile(path.join(profileData, 'data', 'chats', 'chat-1.json'), 'utf8'), '{"id":"chat-1","turns":5}\n')

  // 3) 若降级后启动失败执行 runtime-rollback：应同时切回 0.4.0-alpha.1 并还原降级前的 v3 storages/
  const rbBack = runTool(root, 'runtime-rollback')
  assert.equal(rbBack.active, '0.4.0-alpha.1')
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
  assert.equal(findLatestVerifiedPre04Backup(backupsRoot).hasVerifiedBackup, true)
})

test('source-update.mjs runtimeReconcile：0.4.x + v3 回退到 <0.4.0 内置运行时时禁止静默切入崩溃，记录 storageVersionMismatch 与备份可用状态', async (t) => {
  const { root, profileData } = await makeAndroidRoot(t, {
    bundledVersion: '0.2.2-rc.5',
    activeVersion: '0.4.0-alpha.1',
    extraRuntimes: ['0.2.2-rc.5', '0.4.0-alpha.1'],
    workspaceVersion: 2,
    scheduleVersion: 2,
  })
  const storagesRoot = path.join(profileData, 'storages')
  const backupsRoot = path.join(profileData, 'storages-backups')

  // 创建一份 verified pre-0.4 备份，然后把 storages 升至 v3
  const preBackup = backupPre04Storages({
    storagesRoot,
    backupRoot: backupsRoot,
    fromVersion: '0.2.2-rc.5',
    toVersion: '0.4.0-alpha.1',
  })
  assert.equal(preBackup.backedUp, true)
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))

  // 1) Node 版本过低导致 0.4.0-alpha.1 不兼容，reconcile 拟回退内置 0.2.2-rc.5 -> 必须阻断并报告 storageVersionMismatch
  const blocked = runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.4.0-alpha.1', '--node-version', '24.10.0')
  assert.equal(blocked.kind, 'runtime-reconciled')
  assert.equal(blocked.action, 'blocked')
  assert.equal(blocked.storageVersionMismatch, true)
  assert.equal(blocked.backupAvailable, true)
  assert.equal(blocked.latestBackupDir, preBackup.backupDir)
  assert.equal(blocked.v3Domains.length, 1)
  assert.equal(normalizeLink(await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))), '../../runtimes/0.4.0-alpha.1/runtime')
  assert.equal(JSON.parse(await readFile(path.join(root, 'active-runtime.json'), 'utf8')).active, '0.4.0-alpha.1')
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)

  // 2) 显式传入 --restore-pre-04-storage 后，允许归档 v3 并恢复 v2 后回退内置 0.2.2-rc.5
  const restored = runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.4.0-alpha.1', '--node-version', '24.10.0', '--restore-pre-04-storage')
  assert.equal(restored.kind, 'runtime-reconciled')
  assert.equal(restored.action, 'fallback')
  assert.equal(restored.active, '0.2.2-rc.5')
  assert.equal(restored.storageVersionMismatch, false)
  assert.equal(restored.restoredPre04Storage, true)
  assert.ok(path.basename(restored.archivedV3Dir).startsWith(V3_ARCHIVE_PREFIX))
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  assert.equal(normalizeLink(await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))), '../../runtimes/0.2.2-rc.5/runtime')
})

test('source-update.mjs：无有效 pre-0.4 备份时的显式降级阻断、APK usr/lib 布局加载与缺失槽位 reconcile 守卫', async (t) => {
  const { root, profileData } = await makeAndroidRoot(t, {
    bundledVersion: '0.2.2-rc.5',
    activeVersion: '0.4.0-alpha.1',
    extraRuntimes: ['0.2.2-rc.5', '0.3.0-rc.2', '0.4.0-alpha.1'],
    workspaceVersion: 3,
    scheduleVersion: 3,
  })

  // 1) 无 pre-0.4 备份时即使传 --restore-pre-04-storage 也必须干净阻断、零副作用
  const noBackupPrep = runToolRaw(root, 'runtime-switch-prepare', '--id', '0.3.0-rc.2', '--node-version', '24.24.0', '--restore-pre-04-storage')
  assert.notEqual(noBackupPrep.status, 0)
  assert.equal(noBackupPrep.result?.code, 'STORAGE_PRE_04_BACKUP_UNAVAILABLE')
  assert.equal(noBackupPrep.result?.storageVersionMismatch, true)
  assert.equal(noBackupPrep.result?.backupAvailable, false)
  assert.equal(existsSync(path.join(root, 'runtime-switch-backup')), false)
  assert.equal(normalizeLink(await readlink(path.join(root, 'home', '.dsh-tavern', 'runtime'))), '../../runtimes/0.4.0-alpha.1/runtime')

  // 2) APK 真实目录布局：source-update.mjs 在 <root>/usr/lib/dsh-android/，storage-compatibility.mjs 在 <root>/src/bin/
  const apkShimDir = path.join(root, 'usr', 'lib', 'dsh-android')
  await put(path.join(apkShimDir, 'source-update.mjs'), await readFile(TOOL, 'utf8'))
  await put(path.join(apkShimDir, 'agy-link-patch.mjs'), await readFile(path.join(REPO, 'android', 'native', 'shims', 'agy-link-patch.mjs'), 'utf8'))
  await put(path.join(root, 'src', 'bin', 'storage-compatibility.mjs'), await readFile(path.join(REPO, 'bin', 'storage-compatibility.mjs'), 'utf8'))

  const apkProc = spawnSync(process.execPath, [
    path.join(apkShimDir, 'source-update.mjs'),
    'runtime-reconcile',
    '--bundled', '0.2.2-rc.5',
    '--preferred', '0.4.0-missing',
    '--node-version', '24.24.0',
    '--restore-pre-04-storage',
    '--root', root,
  ], { encoding: 'utf8', windowsHide: true })
  assert.equal(apkProc.status, 0, apkProc.stderr)
  const apkLine = apkProc.stdout.trim().split('\n').filter(l => l.startsWith('RESULT ')).pop()
  assert.ok(apkLine)
  const apkReconcile = JSON.parse(apkLine.slice(7))
  assert.equal(apkReconcile.action, 'blocked')
  assert.equal(apkReconcile.storageVersionMismatch, true)
  assert.equal(apkReconcile.backupAvailable, false)
  assert.equal(apkReconcile.restoreRequested, true)
  assert.equal(inspectStorageDomains(path.join(profileData, 'storages')).domains.workspace.version, 3)

  // 3) preferred === bundledId (<0.4.0) 且 storages 已是 v3 时，reconcile 同样阻断静默降级
  const directBundled = runTool(root, 'runtime-reconcile', '--bundled', '0.2.2-rc.5', '--preferred', '0.2.2-rc.5', '--node-version', '24.24.0')
  assert.equal(directBundled.action, 'blocked')
  assert.equal(directBundled.storageVersionMismatch, true)
  assert.equal(directBundled.backupAvailable, false)
})

test('CLI / Desktop 安装与启动守卫（profile-installation.mjs & service-lifecycle.mjs）', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'cli-desktop-storage-guard-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const { storagesRoot, backupRoot } = defaultStoragePaths(home)
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 2))
  await put(path.join(storagesRoot, 'schedule.json'), unitJson('schedule', 2))

  const upgrade = { dshHome: home, dshVersion: '0.4.0-alpha.1' }
  guardProfileStorageForDshVersion(upgrade)
  assert.equal(existsSync(backupRoot), false)
  const start = guardServiceStorageForDshVersion(upgrade)
  assert.equal(findLatestVerifiedPre04Backup(backupRoot).hasVerifiedBackup, true)
  assert.throws(() => guardServiceStorageForDshVersion(upgrade), /仍由其他进程使用/)
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  start.commit()
  start.release()

  // 2) 升级为 v3 后，CLI/Desktop 安装或启动 <0.4.0-0 默认被阻断
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  assert.throws(
    () => guardProfileStorageForDshVersion({ dshHome: home, dshVersion: '0.3.0-rc.4', restorePre04Backup: false }),
    error => error.code === 'STORAGE_V3_DOWNGRADE_BLOCKED',
  )
  assert.throws(
    () => guardServiceStorageForDshVersion({ dshHome: home, dshVersion: '0.2.2-rc.5', restorePre04Backup: false }),
    error => error.code === 'STORAGE_V3_DOWNGRADE_BLOCKED',
  )

  const downgrade = { dshHome: home, dshVersion: '0.2.2-rc.5', restorePre04Backup: true }
  guardProfileStorageForDshVersion(downgrade)
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
  const failed = guardServiceStorageForDshVersion(downgrade)
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  await put(path.join(storagesRoot, 'failed.json'), '{}')
  failed.rollback()
  failed.release()
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
  assert.equal(existsSync(path.join(storagesRoot, 'failed.json')), false)

  const restored = guardServiceStorageForDshVersion(downgrade)
  restored.commit()
  restored.release()
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  const archive = readdirSync(backupRoot).find(name => name.startsWith(V3_ARCHIVE_PREFIX))
  assert.equal(inspectStorageDomains(path.join(backupRoot, archive, 'storages')).domains.workspace.version, 3)

  // 4) detectRuntimeDshVersion 可从 CLI 运行时与 --version 回退路径准确识别 0.4.0-alpha.1 版本
  const fakeRuntime = path.join(home, 'fake-runtime')
  await makeFakeDshRuntime(fakeRuntime, '0.4.0-alpha.1')
  const detected = detectRuntimeDshVersion({
    dsh: path.join(fakeRuntime, 'bin', 'dsh'),
    host: 'cli',
  })
  assert.equal(detected, '0.4.0-alpha.1')

  const detectedViaProbe = detectRuntimeDshVersion({
    dsh: path.join(home, 'non-standard-dsh-bootstrap'),
    host: 'desktop',
    platform: 'linux',
    run: () => ({ status: 0, stdout: '0.4.0-alpha.1\n', stderr: '' }),
  })
  assert.equal(detectedViaProbe, '0.4.0-alpha.1')
})

test('apk-upgrade-smoke.mjs ensureCredentialsYamlWithMarker 始终产出非空合法 YAML 且保留升级标记', () => {
  const marker = '# upgrade-marker-1700000000000'
  const cases = [
    { label: '空文件', input: '' },
    { label: '纯空白', input: '   \n\t\n' },
    { label: '仅注释', input: '# existing comment\n' },
    { label: 'null 标量', input: 'null\n' },
    { label: '无换行空映射', input: '{}' },
    { label: '无换行平铺凭据', input: 'DEEPSEEK_API_KEY: sk-demo' },
    { label: 'v1 结构化凭据', input: 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-demo\n' },
  ]

  for (const item of cases) {
    const output = ensureCredentialsYamlWithMarker(item.input, marker)
    assert.ok(output.includes(marker), `${item.label} 应包含升级标记`)
    const doc = YAML.parseDocument(output)
    assert.equal(doc.errors.length, 0, `${item.label} 产出应无 YAML 语法错误：${JSON.stringify(output)}`)
    const parsed = doc.toJS()
    assert.equal(typeof parsed, 'object', `${item.label} 解析结果应为非空 YAML 映射`)
    assert.notEqual(parsed, null, `${item.label} 解析结果不得为 null（避免 0.4.0 credentials 异常）`)
    assert.equal(Array.isArray(parsed), false, `${item.label} 解析结果不得为数组`)
  }
})

test('A → B → A 复用原快照后恢复 A，缺失、额外文件或链接都不能改选 B', async t => {
  const { profileData } = await makeAndroidRoot(t)
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  const workspace = path.join(storagesRoot, 'workspace.json')
  let index = 0
  const snapshots = []
  for (const label of ['A', 'B', 'A']) {
    await put(workspace, unitJson('workspace', 2, { label }))
    snapshots.push(backupPre04Storages({
      storagesRoot, backupRoot, toVersion: '0.4.0-alpha.1', now: new Date(1730000000000 + 1000 * index++),
    }))
  }
  assert.equal(snapshots[2].reused, true)
  assert.equal(snapshots[2].backupDir, snapshots[0].backupDir)
  const restore = () => assertStorageCompatibleWithRuntime({
    storagesRoot, backupRoot, targetVersion: '0.3.0-rc.4', restorePre04Backup: true,
  })
  await put(workspace, unitJson('workspace', 3))
  assert.equal(restore().restoredFromBackupDir, snapshots[0].backupDir)
  assert.equal(JSON.parse(await readFile(workspace)).tables.label, 'A')
  await put(workspace, unitJson('workspace', 3))
  const extra = path.join(snapshots[0].backupDir, 'storages', 'extra')
  await put(extra, 'unexpected')
  assert.throws(restore, { code: 'STORAGE_PRE_04_BACKUP_UNAVAILABLE' })
  await rm(extra)
  await mkdir(extra)
  assert.equal(verifyPre04Backup(snapshots[0].backupDir).valid, false)
  await rm(extra, { recursive: true })
  await symlink(storagesRoot, extra, 'junction')
  assert.equal(verifyPre04Backup(snapshots[0].backupDir).valid, false)
  assert.throws(restore, { code: 'STORAGE_PRE_04_BACKUP_UNAVAILABLE' })
  await rm(extra)
  await rm(snapshots[0].backupDir, { recursive: true })
  assert.throws(restore, { code: 'STORAGE_PRE_04_BACKUP_UNAVAILABLE' })
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
})

test('Android prepare 目标槽位损坏立即回退，未提交或回退中断后下次启动可以重放', async t => {
  const activeVersion = '0.4.0-alpha.1'
  const target = '0.3.0-rc.2'
  const { root, profileData } = await makeAndroidRoot(t, { activeVersion })
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  backupPre04Storages({ storagesRoot, backupRoot, toVersion: activeVersion })
  const workspace = path.join(storagesRoot, 'workspace.json')
  const original = unitJson('workspace', 3, { label: 'original' })
  await put(workspace, original)
  const pkg = path.join(root, 'home', '.dsh-tavern', 'profiles', 'tavern', 'package.json')
  const originalPkg = await readFile(pkg, 'utf8')
  const slot = path.join(root, 'runtimes', target, 'profile-slot', '.slot-meta.json')
  const journal = path.join(root, 'runtime-switch-backup')
  const prepare = ['runtime-switch-prepare', '--id', target, '--restore-pre-04-storage', '--node-version', '24.24.0']
  const verify = async () => {
    assert.equal(await readFile(workspace, 'utf8'), original)
    assert.equal(await readFile(pkg, 'utf8'), originalPkg)
    assert.equal(JSON.parse(await readFile(path.join(root, 'active-runtime.json'))).active, activeVersion)
    assert.equal(existsSync(journal), false)
  }
  await put(slot, '{bad')
  const failed = runToolRaw(root, ...prepare)
  assert.notEqual(failed.status, 0)
  assert.match(failed.out, /JSON/)
  await verify()
  assert.equal(await readFile(slot, 'utf8'), '{bad')
  const reconcile = runToolRaw(root, 'runtime-reconcile', '--preferred', target, '--bundled', activeVersion,
    '--restore-pre-04-storage', '--node-version', '24.24.0')
  assert.notEqual(reconcile.status, 0)
  assert.match(reconcile.out, /JSON/)
  await verify()
  await rm(slot)
  assert.equal(runTool(root, ...prepare).restoredPre04Storage, true)
  assert.equal(runTool(root, 'runtime-guard', '--prepared').targetVersion, target)
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
  // Interrupt rollback after earlier entries were restored. Repair the
  // inaccessible journal entry, then replay on the normal cold-start path.
  const savedPkg = path.join(journal, path.relative(root, pkg))
  await rm(savedPkg)
  assert.notEqual(runToolRaw(root, 'runtime-rollback').status, 0)
  assert.equal(existsSync(path.join(journal, 'meta.json')), true)
  await put(savedPkg, originalPkg)
  assert.equal(runTool(root, 'runtime-guard').targetVersion, activeVersion)
  await verify()
  assert.equal(runTool(root, 'runtime-guard').targetVersion, activeVersion)
})

test('Android 直接启动按实际链接目标阻断内置旧宿主，显式同槽恢复也可回退', async t => {
  const { root, profileData } = await makeAndroidRoot(t)
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  backupPre04Storages({ storagesRoot, backupRoot, toVersion: '0.4.0-alpha.1' })
  await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
  const blocked = runToolRaw(root, 'runtime-guard')
  assert.notEqual(blocked.status, 0)
  assert.match(blocked.out, /version-mismatch/)
  const prep = runTool(root, 'runtime-switch-prepare', '--id', '0.2.2-rc.5', '--restore-pre-04-storage', '--node-version', '24.24.0')
  assert.equal(prep.noop, false)
  assert.equal(prep.restoredPre04Storage, true)
  runTool(root, 'runtime-rollback')
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
})

test('CLI 进程在升级中退出，下一次旧宿主启动先恢复原目录与快照绑定', async t => {
  const { root, profileData } = await makeAndroidRoot(t)
  const dshHome = path.join(root, 'home', '.dsh-tavern')
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  const workspace = path.join(storagesRoot, 'workspace.json')
  const bound = backupPre04Storages({ storagesRoot, backupRoot, toVersion: '0.4.0-alpha.1' })
  await put(workspace, unitJson('workspace', 2, { label: 'next' }))
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', [
    'import { beginStorageActivation } from ' + JSON.stringify(new URL('../bin/storage-compatibility.mjs', import.meta.url).href),
    'import { writeFileSync } from "node:fs"',
    'beginStorageActivation(' + JSON.stringify({ storagesRoot, backupRoot, targetVersion: '0.4.0-alpha.1' }) + ')',
    'writeFileSync(' + JSON.stringify(workspace) + ', ' + JSON.stringify(unitJson('workspace', 3)) + ')',
    'process.exit(34)',
  ].join('\n')], { encoding: 'utf8', windowsHide: true })
  assert.equal(child.status, 34, child.stderr)
  assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
  const start = guardServiceStorageForDshVersion({ dshHome, dshVersion: '0.3.0-rc.4' })
  try {
    assert.equal(JSON.parse(await readFile(workspace)).tables.label, 'next')
    assert.equal(findLatestVerifiedPre04Backup(backupRoot).validBackup.backupDir, bound.backupDir)
    start.commit()
  } finally { start.release() }
})

test('direct desktop boot guards the real JSON backend until Tavern and HTTP are both ready', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot, getDshRuntimeVersion } = await import(bootUrl.href)
  const modern = isDsh04OrLater(getDshRuntimeVersion?.())
  const root = await mkdtemp(path.join(os.tmpdir(), 'tavern-storage-host-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storagesRoot = path.join(root, 'storages')
  const backupRoot = path.join(root, 'storages-backups')
  const workspace = path.join(storagesRoot, 'workspace.json')
  const pending = path.join(backupRoot, 'activation', 'pending.json')
  const config = path.join(root, 'profile.yml')
  await mkdir(storagesRoot)
  await writeFile(workspace, '{"unit":{"name":"workspace","version":2}}')
  if (!modern) {
    backupPre04Storages({ storagesRoot, backupRoot, toVersion: '0.4.0-alpha.1' })
    await writeFile(workspace, '{"unit":{"name":"workspace","version":3}}')
    const old = process.env.DSH_TAVERN_RESTORE_PRE_04_STORAGE
    process.env.DSH_TAVERN_RESTORE_PRE_04_STORAGE = '1'
    t.after(() => {
      if (old === undefined) delete process.env.DSH_TAVERN_RESTORE_PRE_04_STORAGE
      else process.env.DSH_TAVERN_RESTORE_PRE_04_STORAGE = old
    })
  }
  await writeFile(config, [
    '- id: storage',
    '  name: ' + new URL('../../dsh-storage/lib/index.js', bootUrl).href,
    '- id: tavern-storage-json',
    '  name: ' + new URL('../tavern-plugin/lib/storage-json.js', import.meta.url).href,
    '  config:',
    '    root: ' + JSON.stringify(storagesRoot),
    '- id: storage-domain',
    '  name: ' + new URL('../../dsh-storage-domain/lib/index.js', bootUrl).href,
    '  config:',
    '    backend: json',
  ].join('\n'))
  for (const success of [false, true]) {
    const ctx = await boot('tavern-storage-test', config)
    try {
      assert.ok(ctx.get('storage')?.domain)
      assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 2)
      assert.equal(findLatestVerifiedPre04Backup(backupRoot).hasVerifiedBackup, true)
      if (modern) await writeFile(workspace, '{"unit":{"name":"workspace","version":3}}')
      const server = new EventEmitter()
      ctx.emit('tavern/storage-ready', { server })
      assert.equal(existsSync(pending), true)
      if (success) server.emit('listening')
      assert.equal(existsSync(pending), !success)
    } finally { await ctx.fiber.dispose() }
    assert.equal(existsSync(pending), false)
    assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, success === modern ? 3 : 2)
  }
})

test('CLI 启动器提前退出后，已就绪宿主保留独占权并提交存储', { timeout: 15000 }, async t => {
  const { profileData } = await makeAndroidRoot(t)
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  const options = { storagesRoot, backupRoot, targetVersion: '0.4.0-alpha.1' }
  const launcher = spawn(process.execPath, ['--input-type=module', '-e', [
    'import { beginStorageActivation } from ' + JSON.stringify(new URL('../bin/storage-compatibility.mjs', import.meta.url).href),
    'const activation = beginStorageActivation(' + JSON.stringify(options) + ')',
    'process.send(activation.token)',
    'process.once("message", () => process.exit(0))',
  ].join('\n')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true })
  const exited = once(launcher, 'exit')
  t.after(() => { if (launcher.exitCode === null) launcher.kill() })
  const [join] = await Promise.race([once(launcher, 'message'), exited.then(() => { throw Error('启动器未创建存储锁') })])
  const host = beginStorageActivation({ ...options, join })
  const pending = path.join(backupRoot, 'activation', 'pending.json')
  try {
    await put(path.join(storagesRoot, 'workspace.json'), unitJson('workspace', 3))
    host.commit()
    assert.equal(existsSync(pending), true)
    launcher.send('exit')
    await exited
    assert.throws(() => beginStorageActivation(options), /仍由其他进程使用/)
    for (let i = 0; i < 50 && existsSync(pending); i++) await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(existsSync(pending), false)
  } finally { host.release() }
  const next = beginStorageActivation(options)
  try {
    assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
    next.commit()
  } finally { next.release() }
})

test('CLI 启动失败时必须先停写入进程，才能换回原存储', { timeout: 15000 }, async t => {
  const { stopStartupChild } = await import('../bin/service-startup.mjs')
  const { profileData } = await makeAndroidRoot(t)
  const storagesRoot = path.join(profileData, 'storages')
  const backupRoot = path.join(profileData, 'storages-backups')
  const workspace = path.join(storagesRoot, 'workspace.json')
  const original = await readFile(workspace, 'utf8')
  const options = { storagesRoot, backupRoot, targetVersion: '0.4.0-alpha.1' }
  const activation = beginStorageActivation(options)
  const child = spawn(process.execPath, ['--input-type=module', '-e', [
    'import { beginStorageActivation } from ' + JSON.stringify(new URL('../bin/storage-compatibility.mjs', import.meta.url).href),
    'import { writeFileSync } from "node:fs"',
    'beginStorageActivation(' + JSON.stringify({ ...options, join: activation.token }) + ')',
    'writeFileSync(' + JSON.stringify(workspace) + ', ' + JSON.stringify(unitJson('workspace', 3)) + ')',
    'process.send("writing")',
    'setInterval(() => {}, 1000)',
  ].join('\n')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true })
  try {
    await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw Error('宿主提早退出') })])
    assert.throws(() => activation.rollback(), /宿主尚未退出/)
    assert.equal(inspectStorageDomains(storagesRoot).domains.workspace.version, 3)
    await stopStartupChild(child)
    activation.rollback()
    assert.equal(await readFile(workspace, 'utf8'), original)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    activation.release()
  }
})
