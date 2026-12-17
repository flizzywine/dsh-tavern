import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import downloadModule from '../bin/download.cjs'
import { parseUpdateOptions } from '../bin/application-update.mjs'
import { appDependencyFingerprint, appDependencyFingerprintFromEntries } from '../bin/dependency-fingerprint.mjs'
import { createApplicationUpdater } from '../tavern-plugin/lib/application-updater.js'
import { createUpdateStatusController } from '../tavern-plugin/lib/domain/update-status-controller.js'
import { createUploads } from '../tavern-plugin/lib/domain/uploads.js'
import { createLazyApplicationUpdater } from '../tavern-plugin/lib/index.js'
import { createMaintenanceHandlers } from '../tavern-plugin/lib/rpc/maintenance.js'

const { inspectOfflineArchive, extractOfflineArchive } = downloadModule

// Minimal pure-Node ZIP writer (stored, method 0) for deterministic tests.
function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const [name, raw] of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(dataBuf.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuf, dataBuf)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(dataBuf.length, 20)
    central.writeUInt32LE(dataBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + dataBuf.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

function makeOfflineZip(dir, {
  version = '3.8.0',
  revision = 'a'.repeat(40),
  releaseSequence = 2500,
  files = {},
  executables = ['install.sh'],
  tamperFile = null,
  extraEntries = [],
} = {}) {
  const defaultFiles = {
    'package.json': JSON.stringify({ name: 'dsh-profile-tavern', version, dependencies: { acorn: '8.15.0' } }, null, 2),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'pnpm-workspace.yaml': 'packages:\n  - tavern-plugin\n',
    'install.sh': '#!/bin/sh\necho ok\n',
    'config/dsh-compatibility.json': JSON.stringify({
      adaptedDshVersion: '0.3.0-rc.2',
      minDshVersion: '0.2.3',
      belowDshVersion: '0.4.0',
      minNodeVersion: '24.9.0',
      blockedDshVersions: [],
    }),
    'tavern-plugin/package.json': JSON.stringify({ name: 'dsh-tavern-plugin', version, dependencies: {} }),
    'patches/sample.patch': 'diff --git a/x b/x\n',
    ...files,
  }
  const manifestFiles = []
  const zipEntries = []
  for (const [filePath, raw] of Object.entries(defaultFiles)) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8')
    manifestFiles.push({
      path: filePath,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    })
    zipEntries.push([filePath, tamperFile === filePath ? Buffer.concat([buf, Buffer.from('!')]) : buf])
  }
  const manifest = {
    schemaVersion: 2,
    revision,
    ...(releaseSequence ? { releaseSequence } : {}),
    version,
    files: manifestFiles,
    executables,
  }
  zipEntries.push(['dsh-tavern-runtime.json', JSON.stringify(manifest, null, 2)])
  for (const extra of extraEntries) zipEntries.push(extra)
  const zipPath = path.join(dir, `dsh-tavern-v${version}-offline.zip`)
  writeFileSync(zipPath, buildZip(zipEntries))
  return { zipPath, manifest, defaultFiles }
}

test('inspectOfflineArchive & extractOfflineArchive verify, extract, and preserve executables', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-ok-'))
  try {
    const { zipPath } = makeOfflineZip(dir, { version: '3.8.0', revision: 'b'.repeat(40), releaseSequence: 2600 })
    const inspected = await inspectOfflineArchive(zipPath)
    assert.equal(inspected.version, '3.8.0')
    assert.equal(inspected.revision, 'b'.repeat(40))
    assert.equal(inspected.releaseSequence, 2600)
    assert.equal(inspected.compatibility.minDshVersion, '0.2.3')

    const dest = path.join(dir, 'extracted')
    const manifestOut = path.join(dir, 'published.json')
    await extractOfflineArchive(zipPath, manifestOut, dest)

    assert.equal(existsSync(path.join(dest, 'dsh-tavern-runtime.json')), true)
    assert.equal(existsSync(manifestOut), true)
    assert.equal(JSON.parse(readFileSync(manifestOut, 'utf8')).version, '3.8.0')
    if (process.platform !== 'win32') {
      assert.ok((statSync(path.join(dest, 'install.sh')).mode & 0o111) !== 0)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('inspectOfflineArchive rejects non-ZIP, GitHub Source Zip, tampered SHA-256, and disallowed paths', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-bad-'))
  try {
    const notZip = path.join(dir, 'not.zip')
    writeFileSync(notZip, 'hello world')
    await assert.rejects(() => inspectOfflineArchive(notZip), err => err.code === 'OFFLINE_ARCHIVE')

    const sourceZip = path.join(dir, 'dsh-tavern-3.7.0.zip')
    writeFileSync(sourceZip, buildZip([
      ['dsh-tavern-3.7.0/package.json', '{"version":"3.7.0"}'],
      ['dsh-tavern-3.7.0/README.md', '# hi'],
    ]))
    await assert.rejects(
      () => inspectOfflineArchive(sourceZip),
      err => err.code === 'OFFLINE_SOURCE_ZIP' && err.message.includes('dsh-tavern-vX.Y.Z-offline.zip'),
    )

    const { zipPath: tampered } = makeOfflineZip(dir, { version: '3.8.1', tamperFile: 'package.json' })
    await assert.rejects(() => inspectOfflineArchive(tampered), err => err.code === 'OFFLINE_CHECKSUM')

    const { zipPath: badPath } = makeOfflineZip(dir, {
      version: '3.8.2',
      extraEntries: [['../evil.txt', 'nope']],
    })
    await assert.rejects(() => inspectOfflineArchive(badPath), err => err.code === 'OFFLINE_ARCHIVE')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('appDependencyFingerprintFromEntries matches on-disk appDependencyFingerprint', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-fp-'))
  try {
    const { zipPath } = makeOfflineZip(dir)
    const dest = path.join(dir, 'app')
    await extractOfflineArchive(zipPath, null, dest)
    const inspected = await inspectOfflineArchive(zipPath)
    assert.equal(appDependencyFingerprintFromEntries(inspected.entries), appDependencyFingerprint(dest))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('applicationUpdater inspectOffline & startOffline check compatibility, depsChanged, and launch updater', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-updater-'))
  try {
    const dshHome = path.join(dir, 'home')
    const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
    const sourceRoot = path.join(dir, 'app')
    mkdirSync(dataRoot, { recursive: true })

    // Seed installed app at 3.7.0
    const { zipPath: v37Zip } = makeOfflineZip(dir, { version: '3.7.0', revision: '1'.repeat(40), releaseSequence: 2400 })
    await extractOfflineArchive(v37Zip, null, sourceRoot)

    // Build 3.8.0 offline package with identical dependencies
    const { zipPath: v38Zip } = makeOfflineZip(dir, { version: '3.8.0', revision: '2'.repeat(40), releaseSequence: 2500 })
    // Build 3.6.0 downgrade package with changed lockfile
    const { zipPath: v36Zip } = makeOfflineZip(dir, {
      version: '3.6.0',
      revision: '3'.repeat(40),
      releaseSequence: 2300,
      files: { 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n# changed\n' },
    })

    const launched = []
    const updater = createApplicationUpdater({
      dataRoot,
      sourceRoot,
      dshHome,
      runtimeHost: 'cli',
      platform: 'linux',
      nodeVersion: '24.12.0',
      isProcessAlive: () => true,
      spawnProcess(cmd, args, opts) {
        launched.push({ cmd, args, opts })
        const child = new EventEmitter()
        child.pid = process.pid
        child.unref = () => {}
        queueMicrotask(() => child.emit('spawn'))
        return child
      },
    })

    const up = await updater.inspectOffline(v38Zip)
    assert.equal(up.relation, 'upgrade')
    assert.equal(up.compatible, true)
    assert.equal(up.depsChanged, false)

    const down = await updater.inspectOffline(v36Zip)
    assert.equal(down.relation, 'downgrade')
    assert.equal(down.compatible, true)
    assert.equal(down.depsChanged, true)

    // Incompatible desktop host version is blocked
    const badHostUpdater = createApplicationUpdater({
      dataRoot,
      sourceRoot,
      dshHome,
      runtimeHost: 'desktop',
      currentDshVersion: '0.1.9',
      nodeVersion: '24.12.0',
    })
    const incompat = await badHostUpdater.inspectOffline(v38Zip)
    assert.equal(incompat.compatible, false)
    assert.match(incompat.compatibilityReason, /不在支持范围内/)
    await assert.rejects(() => badHostUpdater.startOffline(v38Zip), /不在支持范围内/)

    // Compatible CLI offline upgrade launches updater with --offline-archive and --cleanup-offline-archive
    const started = await updater.startOffline(v38Zip, { cleanupArchive: true })
    assert.equal(started.phase, 'running')
    assert.equal(launched.length, 1)
    assert.ok(launched[0].args.includes('--offline-archive'))
    assert.ok(launched[0].args.includes(v38Zip))
    assert.ok(launched[0].args.includes('--cleanup-offline-archive'))
    assert.ok(launched[0].args.includes('--target-commit'))
    assert.ok(launched[0].args.includes('2'.repeat(40)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('parseUpdateOptions validates --offline-archive and --cleanup-offline-archive', () => {
  const parsed = parseUpdateOptions(['--host', 'cli', '--offline-archive', '/tmp/pkg.zip', '--cleanup-offline-archive'])
  assert.equal(parsed.offlineArchive, '/tmp/pkg.zip')
  assert.equal(parsed.cleanupOfflineArchive, true)
  assert.throws(() => parseUpdateOptions(['--offline-archive', 'relative/pkg.zip']), /绝对路径/)
})

test('update-status-controller inspectOffline and performOffline drive running state', async () => {
  const calls = []
  const controller = createUpdateStatusController({
    async call(method, payload) {
      calls.push({ method, payload })
      if (method === 'getUpdateStatus') return { status: { phase: 'idle', host: 'cli', currentVersion: '3.7.0' } }
      if (method === 'inspectOfflineUpdate') return { uploadId: payload.uploadId, inspection: { version: '3.8.0', compatible: true } }
      if (method === 'startOfflineUpdate') return { status: { phase: 'running', host: 'cli', latestVersion: '3.8.0' } }
      throw new Error('unexpected ' + method)
    },
    confirm: async () => true,
    errors: { report() {}, resolve() {} },
    browser: {
      location: { protocol: 'http:', origin: 'http://127.0.0.1:3088', reload() {} },
      fetch: async () => ({ ok: true }),
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval() {},
    },
  })
  controller.start()
  await new Promise(resolve => setTimeout(resolve, 10))
  const inspected = await controller.inspectOffline('upload-123')
  assert.equal(inspected.inspection.version, '3.8.0')
  await controller.performOffline('upload-123')
  assert.equal(controller.getSnapshot().phase, 'running')
  assert.equal(controller.getSnapshot().latestVersion, '3.8.0')
  assert.deepEqual(calls.map(c => c.method), ['getUpdateStatus', 'inspectOfflineUpdate', 'startOfflineUpdate'])
  controller.stop()
})

test('createLazyApplicationUpdater forwards inspectOffline/startOffline for sidebar RPC', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-lazy-'))
  try {
    const dshHome = path.join(dir, 'home')
    const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
    const sourceRoot = path.join(dir, 'app')
    mkdirSync(dataRoot, { recursive: true })

    const { zipPath: v37Zip } = makeOfflineZip(dir, { version: '3.7.0', revision: '1'.repeat(40), releaseSequence: 2400 })
    await extractOfflineArchive(v37Zip, null, sourceRoot)
    const { zipPath: v38Zip } = makeOfflineZip(dir, { version: '3.8.0', revision: '2'.repeat(40), releaseSequence: 2500 })

    const launched = []
    const lazyUpdater = createLazyApplicationUpdater({
      dataRoot,
      options: {
        dataRoot,
        sourceRoot,
        dshHome,
        runtimeHost: 'cli',
        platform: 'linux',
        nodeVersion: '24.12.0',
        isProcessAlive: () => true,
        spawnProcess(cmd, args, opts) {
          launched.push({ cmd, args, opts })
          const child = new EventEmitter()
          child.pid = process.pid
          child.unref = () => {}
          queueMicrotask(() => child.emit('spawn'))
          return child
        },
      },
    })

    assert.equal(typeof lazyUpdater.inspectOffline, 'function')
    assert.equal(typeof lazyUpdater.startOffline, 'function')

    const offlineUpdateUploads = createUploads({ root: path.join(dir, 'uploads'), maxBytes: 50 * 1024 * 1024 })
    const uploaded = await offlineUpdateUploads.receive(Readable.from([readFileSync(v38Zip)]))
    const handlers = createMaintenanceHandlers({
      applicationUpdater: lazyUpdater,
      offlineUpdateUploads,
      str: value => typeof value === 'string' ? value : '',
    })

    const inspected = await handlers.inspectOfflineUpdate({ uploadId: uploaded.id })
    assert.equal(inspected.uploadId, uploaded.id)
    assert.equal(inspected.inspection.version, '3.8.0')
    assert.equal(inspected.inspection.relation, 'upgrade')
    assert.equal(inspected.inspection.compatible, true)

    const started = await handlers.startOfflineUpdate({ uploadId: uploaded.id })
    assert.equal(started.status.phase, 'running')
    assert.equal(launched.length, 1)
    assert.ok(launched[0].args.includes('--offline-archive'))
    assert.ok(launched[0].args.includes('--cleanup-offline-archive'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('applicationUpdater flags git checkout in status() and inspectOffline() before apply', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-git-'))
  try {
    const dshHome = path.join(dir, 'home')
    const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
    const sourceRoot = path.join(dir, 'app')
    mkdirSync(dataRoot, { recursive: true })

    const { zipPath: v37Zip } = makeOfflineZip(dir, { version: '3.7.0', revision: '1'.repeat(40), releaseSequence: 2400 })
    await extractOfflineArchive(v37Zip, null, sourceRoot)
    mkdirSync(path.join(sourceRoot, '.git'), { recursive: true })

    const { zipPath: v38Zip } = makeOfflineZip(dir, { version: '3.8.0', revision: '2'.repeat(40), releaseSequence: 2500 })
    const updater = createApplicationUpdater({
      dataRoot,
      sourceRoot,
      dshHome,
      runtimeHost: 'cli',
      platform: 'darwin',
      nodeVersion: '24.12.0',
    })

    const st = await updater.status()
    assert.equal(st.gitCheckout, true)
    assert.match(st.inAppUpdateBlockedReason, /Git 仓库/)

    const inspected = await updater.inspectOffline(v38Zip)
    assert.equal(inspected.compatible, false)
    assert.equal(inspected.gitCheckout, true)
    assert.match(inspected.compatibilityReason, /Git 仓库/)

    await assert.rejects(() => updater.startOffline(v38Zip), /Git 仓库/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createLazyApplicationUpdater retries after transient load failure and forwards dynamic methods', async () => {
  const { createLazyApplicationUpdater } = await import('../tavern-plugin/lib/index.js')
  let attempts = 0
  const facade = createLazyApplicationUpdater({
    dataRoot: os.tmpdir(),
    options: {},
    load: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('transient-load-failure')
      return {
        createApplicationUpdater: () => ({
          status: async () => ({ phase: 'idle', attempts }),
          futureAction: async value => ({ ok: true, value }),
        }),
      }
    },
  })

  await assert.rejects(() => facade.status(), /transient-load-failure/)
  const recovered = await facade.status()
  assert.deepEqual(recovered, { phase: 'idle', attempts: 2 })
  assert.deepEqual(await facade.futureAction('x'), { ok: true, value: 'x' })
  assert.equal(attempts, 2)
})
