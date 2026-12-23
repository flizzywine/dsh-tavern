import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createLinuxSessionPublisher, createWindowsSessionPublisher, publishStagedSessionFile } from '../tavern-plugin/lib/domain/session-upgrade-publication.js'

async function fixture(t) {
  const root = await fs.mkdtemp(join(process.env.DSH_TEST_PUBLICATION_VOLUME || tmpdir(), 'session-publish-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return { first: join(root, 'staged-first'), second: join(root, 'staged-second'), target: join(root, 'session.v4.jsonl.zstd') }
}

test('only a missing hard-link capability reaches the alternate publisher', async t => {
  const { first, target } = await fixture(t)
  await fs.writeFile(first, 'new generation', { flag: 'wx' })
  await fs.writeFile(target, 'recent progress', { flag: 'wx' })
  let failure = 'ENOTSUP'
  let calls = 0
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error(failure), { code: failure }) })
  syncBuiltinESMExports()
  const publish = async (staging, final) => {
    calls++
    assert.equal(await fs.readFile(staging, 'utf8'), 'new generation')
    assert.equal(final, target)
    throw Object.assign(new Error('destination exists'), { code: 'EEXIST' })
  }
  try {
    await assert.rejects(publishStagedSessionFile(first, target, publish), { code: 'EEXIST' })
    failure = 'EEXIST'
    await assert.rejects(publishStagedSessionFile(first, target, publish), { code: 'EEXIST' })
    failure = 'EIO'
    await assert.rejects(publishStagedSessionFile(first, target, publish), { code: 'EIO' })
    assert.equal(calls, 1)
    assert.equal(await fs.readFile(target, 'utf8'), 'recent progress')
  } finally { t.mock.restoreAll(); syncBuiltinESMExports() }
})

test('mobile without a native link uses only the supplied no-replace publisher', async t => {
  const { first, target } = await fixture(t)
  const previous = process.env.DSH_ANDROID_HOST
  process.env.DSH_ANDROID_HOST = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_ANDROID_HOST
    else process.env.DSH_ANDROID_HOST = previous
  })
  await fs.writeFile(first, 'staged', { flag: 'wx' })
  await assert.rejects(publishStagedSessionFile(first, target), /缺少可用的原子发布方式/)
  await assert.rejects(fs.stat(target), { code: 'ENOENT' })
  const publisher = t.mock.fn(async (from, to) => {
    assert.equal(from, first)
    assert.equal(to, target)
    throw Object.assign(new Error('destination exists'), { code: 'EEXIST' })
  })
  await fs.writeFile(target, 'recent progress', { flag: 'wx' })
  await assert.rejects(publishStagedSessionFile(first, target, publisher), { code: 'EEXIST' })
  assert.equal(publisher.mock.callCount(), 1)
  assert.equal(await fs.readFile(target, 'utf8'), 'recent progress')
})

const koffiRoot = process.env.DSH_TEST_PUBLICATION_KOFFI_ROOT
test('macOS exFAT without a publisher leaves the final name absent', {
  skip: process.platform !== 'darwin' || !process.env.DSH_TEST_PUBLICATION_VOLUME
}, async t => {
  const { first, target } = await fixture(t)
  await fs.writeFile(first, 'complete staged log', { flag: 'wx' })
  await assert.rejects(publishStagedSessionFile(first, target), /缺少可用的原子发布方式/)
  assert.equal(await fs.readFile(first, 'utf8'), 'complete staged log')
  await assert.rejects(fs.stat(target), { code: 'ENOENT' })
})

test('native publication leaves an existing target intact and preserves the losing staged file', {
  skip: !['linux', 'win32'].includes(process.platform) || !koffiRoot
}, async t => {
  const { first, second, target } = await fixture(t)
  const contenders = [
    { path: first, data: Buffer.alloc(128 * 1024, 'a') },
    { path: second, data: Buffer.alloc(128 * 1024, 'b') }
  ]
  for (const { path, data } of contenders) await fs.writeFile(path, data, { flag: 'wx' })
  const requireVolume = Boolean(process.env.DSH_TEST_PUBLICATION_VOLUME)
  if (requireVolume) await assert.rejects(fs.link(first, target))
  const moduleUrl = new URL('../tavern-plugin/lib/domain/session-upgrade-publication.js', import.meta.url).href
  const run = promisify(execFile)
  const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath
  const results = await Promise.allSettled(contenders.map(({ path }, index) => run(node, ['--input-type=module', '-e', `
    import { readdir, writeFile } from 'node:fs/promises'
    import { dirname, join } from 'node:path'
    import { createRequire } from 'node:module'
    import { setTimeout } from 'node:timers/promises'
    import { createLinuxSessionPublisher, createWindowsSessionPublisher, publishStagedSessionFile } from ${JSON.stringify(moduleUrl)}
    const [staging, target, index, koffiRoot, requireVolume] = process.argv.slice(1)
    const require = createRequire(join(koffiRoot, 'package.json'))
    const koffi = require('koffi')
    const createPublisher = process.platform === 'win32' ? createWindowsSessionPublisher : createLinuxSessionPublisher
    const publish = createPublisher(() => koffi)
    const directory = dirname(target)
    await writeFile(join(directory, 'ready-' + index), '', { flag: 'wx' })
    while ((await readdir(directory)).filter(name => name.startsWith('ready-')).length !== 2) await setTimeout(5)
    try {
      if (requireVolume === 'true') await publishStagedSessionFile(staging, target, publish)
      else await publish(staging, target)
      console.log('published')
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      console.log('occupied')
    }
  `, path, target, String(index), koffiRoot, String(requireVolume)], { timeout: 10000 })))
  const failures = results.filter(result => result.status === 'rejected')
  if (failures.length) throw (failures.find(result => !result.reason.killed) ?? failures[0]).reason
  const winner = results.findIndex(result => result.value.stdout.trim() === 'published')
  assert.notEqual(winner, -1)
  const loser = 1 - winner
  assert.equal(results[loser].value.stdout.trim(), 'occupied')
  assert.deepEqual(await fs.readFile(target), contenders[winner].data)
  assert.deepEqual(await fs.readFile(contenders[loser].path), contenders[loser].data)
  await assert.rejects(fs.stat(contenders[winner].path), { code: 'ENOENT' })
  if (requireVolume) {
    // The losing file remains complete and can still publish to another name.
    const otherTarget = target + '.new'
    const require = createRequire(join(koffiRoot, 'package.json'))
    const createPublisher = process.platform === 'win32' ? createWindowsSessionPublisher : createLinuxSessionPublisher
    const publish = createPublisher(() => require('koffi'))
    await publishStagedSessionFile(contenders[loser].path, otherTarget, publish)
    assert.deepEqual(await fs.readFile(otherTarget), contenders[loser].data)
    await assert.rejects(fs.stat(contenders[loser].path), { code: 'ENOENT' })
  }
})
