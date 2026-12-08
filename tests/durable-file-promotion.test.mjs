import assert from 'node:assert/strict'
import { mkdtemp, open, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises'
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

test('超过安全期限的写锁即使 PID 存活也会被回收', async function (t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const target = path.join(root, 'card.json')
  await writeFile(target, '{}')
  await writeFile(target + '.write-lock', JSON.stringify({ pid: process.pid, writerId: 'old-writer', createdAt: Date.now() - 120_000 }) + '\n')

  await createDurableFilePromotion({ writerId: 'writer-b' }).write(target, '{"saved":true}')

  assert.equal((await readFile(target, 'utf8')), '{"saved":true}')
})

test('写锁靠文件存在互斥；崩溃后缺少属主记录的旧锁按年龄回收', async function (t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-file-promotion-'))
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const target = path.join(root, 'head.json'), lock = target + '.write-lock'
  // Stores whose live locks never expire by age (the conversation head) still recover an empty crash leftover.
  const promotion = createDurableFilePromotion({ writeLockStaleMs: Number.MAX_SAFE_INTEGER })

  await writeFile(lock, '')
  await assert.rejects(promotion.write(target, 'blocked'), { code: 'DSH_TAVERN_WRITE_CONFLICT' }, 'a lock being created right now is respected')
  const old = new Date(Date.now() - 120_000)
  await utimes(lock, old, old)
  const result = await promotion.write(target, 'saved')
  assert.equal(result.status, 'promoted')
  assert.equal(await readFile(target, 'utf8'), 'saved')
  assert.equal((await readdir(root)).includes('head.json.write-lock'), false)

  // A live writer's lock with its owner record still excludes others.
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const held = promotion.update(target, () => {
    entered.resolve()
    return release.promise
  })
  await Promise.race([entered.promise, held])
  try {
    await assert.rejects(createDurableFilePromotion({ writeLockStaleMs: Number.MAX_SAFE_INTEGER }).write(target, 'other'), { code: 'DSH_TAVERN_WRITE_CONFLICT' })
  } finally {
    release.resolve()
    await held
  }
  assert.equal(await readFile(target, 'utf8'), 'saved')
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
