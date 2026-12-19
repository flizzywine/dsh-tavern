import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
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
  const require = createRequire(join(koffiRoot, 'package.json'))
  const createPublisher = process.platform === 'win32' ? createWindowsSessionPublisher : createLinuxSessionPublisher
  const publish = createPublisher(() => require('koffi'))
  const contenders = [
    { path: first, data: Buffer.alloc(128 * 1024, 'a') },
    { path: second, data: Buffer.alloc(128 * 1024, 'b') }
  ]
  for (const { path, data } of contenders) await fs.writeFile(path, data, { flag: 'wx' })
  const results = await Promise.allSettled(contenders.map(({ path }) => publish(path, target)))
  const winner = results.findIndex(result => result.status === 'fulfilled')
  assert.notEqual(winner, -1)
  const loser = 1 - winner
  assert.equal(results[loser].status, 'rejected')
  assert.equal(results[loser].reason.code, 'EEXIST')
  assert.deepEqual(await fs.readFile(target), contenders[winner].data)
  assert.deepEqual(await fs.readFile(contenders[loser].path), contenders[loser].data)
  await assert.rejects(fs.stat(contenders[winner].path), { code: 'ENOENT' })
  if (process.env.DSH_TEST_PUBLICATION_VOLUME) {
    // Exercise production fallback selection on a real volume without links.
    const otherTarget = target + '.new'
    await assert.rejects(fs.link(contenders[loser].path, otherTarget))
    await publishStagedSessionFile(contenders[loser].path, otherTarget, publish)
    assert.deepEqual(await fs.readFile(otherTarget), contenders[loser].data)
    await assert.rejects(fs.stat(contenders[loser].path), { code: 'ENOENT' })
  }
})
