import assert from 'node:assert/strict'
import fsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createDurableFilePromotion } from '../tavern-plugin/lib/durable-file-promotion.js'
import { createProfileDataStore, TAVERN_SETTINGS_PATH } from '../tavern-plugin/lib/profile-data-store.js'

test('延迟落盘的设置可被同进程和其它进程的读取端看到，下一次更新保留全部设置', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-deferred-settings-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  let blocked = false
  let duringPromotion
  const writer = createProfileDataStore({ dataRoot, sleep: async () => {}, async rename(from, to) {
    if (blocked) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' })
    await rename(from, to)
    duringPromotion = await writer.readJson(TAVERN_SETTINGS_PATH)
  } })
  const reader = createProfileDataStore({ dataRoot, sleep: async () => {}, async rename() {
    throw Object.assign(new Error('sharing violation'), { code: 'EPERM' })
  } })
  const initial = { first: true }
  const pending = { ...initial, second: true }
  await writer.writeJson(TAVERN_SETTINGS_PATH, initial)
  const initialVersion = await writer.version(TAVERN_SETTINGS_PATH)
  blocked = true
  assert.equal((await writer.writeJson(TAVERN_SETTINGS_PATH, pending)).status, 'deferred')
  assert.deepEqual(await writer.readJson(TAVERN_SETTINGS_PATH), pending)
  const pendingVersion = await writer.version(TAVERN_SETTINGS_PATH)
  assert.notEqual(pendingVersion, initialVersion)
  assert.equal(await reader.version(TAVERN_SETTINGS_PATH), pendingVersion)

  const newer = { ...pending, otherWriter: true }
  await reader.updateJson(TAVERN_SETTINGS_PATH, current => ({ ...current, otherWriter: true }))
  assert.deepEqual(await writer.readJson(TAVERN_SETTINGS_PATH), newer)
  assert.equal(await writer.version(TAVERN_SETTINGS_PATH), await reader.version(TAVERN_SETTINGS_PATH))
  blocked = false
  const saved = { ...newer, third: true }
  assert.deepEqual(await writer.updateJson(TAVERN_SETTINGS_PATH, current => ({ ...current, third: true })), saved)
  assert.deepEqual(duringPromotion, saved, '旧待恢复文件不能在新文件变为正式文件后短暂恢复为权威')
  assert.deepEqual(await reader.readJson(TAVERN_SETTINGS_PATH), saved)
  assert.equal((await readdir(dataRoot)).some(name => name.includes('.pending-')), false)
})

test('旧版文件锁保留，空目录可回收，存活进程的锁不按年龄回收', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const promotion = createDurableFilePromotion()
  const previous = JSON.stringify({ pid: process.pid, createdAt: Date.now() - 120_000 })
  await writeFile(lock, previous)
  await assert.rejects(promotion.write(target, 'blocked'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
  assert.equal(await readFile(lock, 'utf8'), previous)
  await assert.rejects(readFile(target), { code: 'ENOENT' })

  await rm(lock)
  await mkdir(lock)
  await promotion.write(target, 'saved')
  await assert.rejects(readFile(lock), { code: 'ENOENT' })

  await mkdir(lock)
  await writeFile(path.join(lock, `owner-${process.pid}-f`), '')
  await assert.rejects(createDurableFilePromotion().write(target, 'blocked'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
  assert.deepEqual(await readdir(lock), [`owner-${process.pid}-f`])
  assert.equal(await readFile(target, 'utf8'), 'saved')
})

test('迟到的空锁创建者不能进入另一位属主的写入区', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const beforeMarker = Promise.withResolvers(), resumeMarker = Promise.withResolvers()
  const winnerEntered = Promise.withResolvers(), releaseWinner = Promise.withResolvers()
  const write = fsPromises.writeFile
  let delayedMarker
  t.mock.method(fsPromises, 'writeFile', async (file, ...args) => {
    if (path.dirname(file) === lock && delayedMarker === undefined) {
      delayedMarker = path.basename(file)
      beforeMarker.resolve()
      await resumeMarker.promise
    }
    return write(file, ...args)
  })
  syncBuiltinESMExports()
  const first = assert.rejects(createDurableFilePromotion().withLock(target, () => {
    assert.fail('the delayed claimant entered the active writer')
  }), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
  let winner
  try {
    await Promise.race([beforeMarker.promise, first])
    winner = createDurableFilePromotion().withLock(target, async () => {
      winnerEntered.resolve()
      await releaseWinner.promise
    })
    await Promise.race([winnerEntered.promise, winner])
    const markers = await readdir(lock)
    assert.equal(markers.length, 1)
    assert.notEqual(markers[0], delayedMarker)
    resumeMarker.resolve()
    await first
    assert.deepEqual(await readdir(lock), markers)
  } finally {
    resumeMarker.resolve()
    releaseWinner.resolve()
    await Promise.allSettled([first, winner])
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
  await assert.rejects(readdir(lock), { code: 'ENOENT' })
})

test('获取、回收和释放写锁时重试临时占用', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  await mkdir(lock)
  const busy = Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
  let mkdirBusy = true, recoverBusy = true, checkBusy = true, markerBusy = true, releaseBusy = true
  let updates = 0
  const ops = { mkdir: fsPromises.mkdir, readdir: fsPromises.readdir, rmdir: fsPromises.rmdir, unlink: fsPromises.unlink }
  t.mock.method(fsPromises, 'mkdir', async (file, ...args) => {
    if (file === lock && mkdirBusy) { mkdirBusy = false; throw busy }
    return ops.mkdir(file, ...args)
  })
  t.mock.method(fsPromises, 'rmdir', async (file, ...args) => {
    if (file === lock && updates === 0 && recoverBusy) { recoverBusy = false; throw busy }
    if (file === lock && updates > 0 && releaseBusy) { releaseBusy = false; throw busy }
    return ops.rmdir(file, ...args)
  })
  t.mock.method(fsPromises, 'readdir', async (file, ...args) => {
    const names = await ops.readdir(file, ...args)
    if (file === lock && names.length && checkBusy) { checkBusy = false; throw busy }
    return names
  })
  t.mock.method(fsPromises, 'unlink', async (file, ...args) => {
    if (path.dirname(file) === lock && updates > 0 && markerBusy) { markerBusy = false; throw busy }
    return ops.unlink(file, ...args)
  })
  syncBuiltinESMExports()
  try {
    await createDurableFilePromotion().update(target, () => { updates++; return 'saved' })
    assert.equal(updates, 1)
    assert.deepEqual([mkdirBusy, recoverBusy, checkBusy, markerBusy, releaseBusy], [false, false, false, false, false])
    assert.equal(await readFile(target, 'utf8'), 'saved')
    await assert.rejects(readdir(lock), { code: 'ENOENT' })
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('持续占用时拒绝获取写锁，写入后的空锁目录可留给下次回收', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  await mkdir(lock)
  const removeDirectory = fsPromises.rmdir
  t.mock.method(fsPromises, 'rmdir', async (file, ...args) => {
    if (file === lock) throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
    return removeDirectory(file, ...args)
  })
  syncBuiltinESMExports()
  const promotion = createDurableFilePromotion()
  try {
    await assert.rejects(promotion.write(target, 'blocked'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
    await assert.rejects(readFile(target), { code: 'ENOENT' })
    await removeDirectory(lock)
    await promotion.write(target, 'saved')
    assert.equal(await readFile(target, 'utf8'), 'saved')
    assert.deepEqual(await readdir(lock), [])
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
  await promotion.write(target, 'recovered')
  assert.equal(await readFile(target, 'utf8'), 'recovered')
  await assert.rejects(readdir(lock), { code: 'ENOENT' })
})

test('死属主标记并发删除时重试 EPERM，持续拒绝时保留原错误', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-dead-marker-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const marker = path.join(lock, 'owner-99999999-a')
  await mkdir(lock)
  await writeFile(marker, '')
  const remove = fsPromises.unlink
  const permission = Object.assign(new Error('sharing violation'), { code: 'EPERM' })
  let attempts = 0
  let deletedByPeer = false
  t.mock.method(fsPromises, 'unlink', async (file, ...args) => {
    if (file === marker) {
      attempts++
      if (await fsPromises.stat(marker).catch(() => null)) {
        if (deletedByPeer) await remove(marker)
        throw permission
      }
    }
    return remove(file, ...args)
  })
  syncBuiltinESMExports()
  try {
    const promotion = createDurableFilePromotion()
    await assert.rejects(promotion.write(target, 'untouched'), error => error === permission)
    assert.ok(attempts > 1)
    assert.equal(await readFile(marker, 'utf8'), '')
    await assert.rejects(readFile(target), { code: 'ENOENT' })
    attempts = 0
    deletedByPeer = true
    await promotion.write(target, 'saved')
    assert.equal(attempts, 2)
    assert.equal(await readFile(target, 'utf8'), 'saved')
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('属主初始化遇到父目录删除竞争时重试，保留持续的 EINVAL', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const write = fsPromises.writeFile
  let faults = 1
  t.mock.method(fsPromises, 'writeFile', async (file, ...args) => {
    if (path.dirname(file) === lock && faults > 0) {
      faults--
      await fsPromises.rmdir(lock)
      throw Object.assign(new Error('invalid argument'), { code: 'EINVAL', syscall: 'open', path: file })
    }
    return write(file, ...args)
  })
  syncBuiltinESMExports()
  const promotion = createDurableFilePromotion()
  try {
    await promotion.write(target, 'saved')
    faults = Infinity
    await assert.rejects(promotion.write(target, 'blocked'), { code: 'EINVAL', syscall: 'open' })
    assert.equal(await readFile(target, 'utf8'), 'saved')
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('回收死属主目录时重试共享 EPERM，保留持续的权限错误', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const stageDeadOwner = async () => {
    await mkdir(lock)
    await writeFile(path.join(lock, 'owner-99999999-a'), '')
  }
  await stageDeadOwner()
  const remove = fsPromises.rmdir
  const permission = Object.assign(new Error('sharing violation'), { code: 'EPERM' })
  const peer = path.join(lock, `owner-${process.pid}-a`)
  let peerClaimed = false
  let faults = 1
  t.mock.method(fsPromises, 'rmdir', async (file, ...args) => {
    if (file === lock && faults-- > 0) {
      if (peerClaimed) await writeFile(peer, '')
      throw permission
    }
    return remove(file, ...args)
  })
  syncBuiltinESMExports()
  try {
    const promotion = createDurableFilePromotion()
    await promotion.write(target, 'saved')
    await stageDeadOwner()
    faults = Infinity
    await assert.rejects(promotion.write(target, 'blocked'), error => error === permission)
    peerClaimed = true
    faults = 1
    await assert.rejects(promotion.write(target, 'blocked by peer'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
    assert.deepEqual(await readdir(lock), [path.basename(peer)])
    assert.equal(await readFile(target, 'utf8'), 'saved')
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

for (const code of ['EACCES', 'EBUSY']) test(`提交与移除属主同时失败时保留两项错误：${code}`, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  await writeFile(target, 'original')
  const writeError = Object.assign(new Error('write failed'), { code: 'EIO' })
  const releaseError = Object.assign(new Error('cannot remove the owner marker'), { code })
  const unlink = fsPromises.unlink
  t.mock.method(fsPromises, 'unlink', async (file, ...args) => {
    if (path.dirname(file) === lock) throw releaseError
    return unlink(file, ...args)
  })
  syncBuiltinESMExports()
  const promotion = createDurableFilePromotion({ rename: async () => { throw writeError } })
  try {
    await assert.rejects(promotion.write(target, 'new'), error =>
      error instanceof AggregateError && error.errors[0] === writeError && error.errors[1] === releaseError)
    assert.equal(await readFile(target, 'utf8'), 'original')
    assert.equal((await readdir(lock)).length, 1)
    await assert.rejects(createDurableFilePromotion().write(target, 'blocked'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('多个进程争抢死属主时，只有一个能进入写入区', { timeout: 10000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'card.json'), lock = target + '.write-lock'
  const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath
  const run = promisify(execFile)
  const module = new URL('../tavern-plugin/lib/durable-file-promotion.js', import.meta.url)
  const crashed = await run(node, ['--input-type=module', '-e', `
    import { createDurableFilePromotion } from ${JSON.stringify(module.href)}
    await createDurableFilePromotion().withLock(process.argv[1], () => process.exit(0))
  `, target])
  assert.equal(crashed.stderr, '')
  const workers = Array.from({ length: 6 }, (_, index) => run(node, ['--input-type=module', '-e', `
    import { createDurableFilePromotion } from ${JSON.stringify(module.href)}
    import { readdir, writeFile } from "node:fs/promises"
    import { dirname, join } from 'node:path'
    import { setTimeout } from "node:timers/promises"
    const root = dirname(process.argv[1])
    const lock = process.argv[1] + '.write-lock'
    const ownMarker = names => names.find(name => name.startsWith('owner-' + process.pid + '-'))
    try {
      await createDurableFilePromotion().withLock(process.argv[1], async () => {
        const before = ownMarker(await readdir(lock))
        await writeFile(join(root, 'settled-' + process.argv[2]), 'entered')
        while ((await readdir(root)).filter(name => name.startsWith('settled-')).length < 6) await setTimeout(20)
        const after = ownMarker(await readdir(lock))
        if (!before || before !== after) throw Error('writer lost its lock')
        console.log('entered')
      })
    } catch (error) {
      if (error.code !== 'DSH_TAVERN_WRITE_CONFLICT') throw error
      await writeFile(join(root, 'settled-' + process.argv[2]), 'busy')
      console.log('busy')
    }
  `, target, String(index)], { timeout: 7000 }))
  const results = await Promise.allSettled(workers)
  const failures = results.filter(result => result.status === 'rejected')
  const failed = failures.find(result => !result.reason.killed) ?? failures[0]
  if (failed) throw failed.reason
  assert.deepEqual(results.map(result => result.value.stdout.trim()).sort(), ['busy', 'busy', 'busy', 'busy', 'busy', 'entered'])
  await assert.rejects(readdir(lock), { code: 'ENOENT' })
})

test('Windows 路径大小写共用进程队列，待恢复文件匹配同一目标', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const a = path.join(root, 'Card.json'), b = path.join(root, 'card.json')
  const promotion = createDurableFilePromotion({ platform: 'win32' })
  const pending = a + '.pending-1-ab'
  await writeFile(pending, 'saved')
  assert.equal((await promotion.read(b)).toString(), 'saved')
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  const first = promotion.withLock(a, async () => { entered.resolve(); await release.promise })
  await Promise.race([entered.promise, first])
  let secondEntered = false
  const second = promotion.withLock(b, () => { secondEntered = true })
  try {
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(secondEntered, false)
  } finally { release.resolve(); await Promise.all([first, second]) }
  assert.equal(secondEntered, true)
})

test('a durable write fsyncs its data but not the write-lock owner record', async function (t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const probe = await open(path.join(root, 'probe'), 'w')
  const proto = Object.getPrototypeOf(probe)
  await probe.close()
  const original = proto.sync, callers = []
  proto.sync = async function () {
    callers.push(/at (?:async )?(\w+)/.exec(new Error().stack.split('\n').slice(2).join('\n'))?.[1])
    return await original.call(this)
  }
  t.after(function () { proto.sync = original })
  const promotion = createDurableFilePromotion({ writerId: 'writer-a' })
  for (let index = 0; index < 3; index++) await promotion.write(path.join(root, 'chat.json'), JSON.stringify({ index }))
  assert.equal(callers.filter(caller => caller === 'writeTarget').length, 3, 'each write fsyncs its data')
  assert.equal(callers.filter(caller => caller === 'withWriteLock').length, 0, 'the lock owner record is not fsynced')
})

test('readWithVersion matches version() across missing, promoted, and pending files', async function (t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-read-version-'))
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const target = path.join(root, 'novel.txt')
  const files = createDurableFilePromotion({ writerId: 'writer-a' })

  assert.equal(await files.readWithVersion(target), undefined)

  await files.write(target, 'first')
  const first = await files.readWithVersion(target)
  assert.equal(first.bytes.toString('utf8'), 'first')
  assert.equal(first.version, await files.version(target))
  assert.ok(first.version.length > 0)

  await files.write(target, 'second version')
  const second = await files.readWithVersion(target)
  assert.equal(second.bytes.toString('utf8'), 'second version')
  assert.equal(second.version, await files.version(target))
  assert.notEqual(second.version, first.version)
})
