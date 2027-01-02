import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createTransferExportStore } from '../tavern-plugin/lib/domain/transfer-store.js'
import { readTransferBundle, readTransferBundleFile } from '../tavern-plugin/lib/domain/transfer-bundle.js'
import { createTransferHandlers } from '../tavern-plugin/lib/rpc/transfer.js'

const threshold = 4 * 1024 * 1024

function handlers(root, transferExports, exportGameSave) {
  return createTransferHandlers({
    dataRoot: root, transferExports, exportGameSave,
    listTavernSessions: async () => ['first', 'second'].map(id => ({ id, sessionId: id, mode: 'story', title: id })),
    fileResources: {}, pluginDataStore: {}, userPluginInstaller: { pluginsDir: path.join(root, 'plugins') },
    TAVERN_PACKAGE_VERSION: '4.0.0',
  })
}

async function isolatedStore(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'transfer-export-lifecycle-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

if (process.argv[2] === 'leave-partial-export') {
  const root = process.argv[3]
  // The second save starts only after the first entry has been written to staging.
  process.on('message', () => {})
  await handlers(root, createTransferExportStore({ root }), async sessionId => {
    if (sessionId === 'second') {
      process.send('first entry written')
      await new Promise(() => {})
    }
    return { filename: 'game.dshsave', buffer: Buffer.from('synthetic save') }
  }).createTransferExport({ selection: { chats: ['first', 'second'] } })
} else {
  test('过期的迁移半包只在导出进程退出后回收', { timeout: 15000 }, async t => {
    const root = await isolatedStore(t)
    const ttlMs = 60_000
    const observer = createTransferExportStore({ root, ttlMs })
    const child = fork(fileURLToPath(import.meta.url), ['leave-partial-export', root], { execArgv: [] })
    const exited = once(child, 'exit')
    try {
      assert.equal(await Promise.race([
        once(child, 'message').then(([message]) => message),
        exited.then(([code]) => { throw new Error('export worker exited before staging: ' + code) }),
      ]), 'first entry written')

      const [staging] = await readdir(root)
      const directory = path.join(root, staging)
      const [partial] = await readdir(directory)
      assert.match(partial, /^bundle\.zip\.tmp-/)
      assert.ok((await readFile(path.join(directory, partial))).length > 0)

      const afterExpiry = Date.now() + 2 * ttlMs
      await observer.sweep(afterExpiry)
      assert.deepEqual(await readdir(directory), [partial], '仍活着的导出进程可以持有超过 TTL 的半包')
      child.kill('SIGKILL')
      await exited
      await observer.sweep()
      assert.deepEqual(await readdir(root), [staging], '重启保留 TTL 内的半包')
      await observer.sweep(afterExpiry)
      assert.deepEqual(await readdir(root), [])
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exited
      observer.close()
    }
  })

  test('并发 RPC 使用 4 MiB 分界，大包令牌重启后仍可重复下载，失败即时清理', async t => {
    const root = await isolatedStore(t)
    const store = createTransferExportStore({ root })
    const restarted = createTransferExportStore({ root })
    t.after(() => { store.close(); restarted.close() })
    const large = createHash('shake256', { outputLength: threshold }).update('large synthetic save').digest()
    const small = large.subarray(0, threshold - 4096)
    const rpc = handlers(root, store, async (sessionId, { sink }) => {
      if (sessionId === 'first') return { filename: 'game.dshsave', buffer: small }
      await sink([large.subarray(0, 11), large.subarray(11, 2048)])
      await sink([large.subarray(2048)])
      return { filename: 'game.dshsave', bytes: large.length }
    })
    const [inline, download] = await Promise.all(['first', 'second'].map(id =>
      rpc.createTransferExport({ name: id, exportId: id, selection: { chats: [id] } })))

    assert.ok(inline.bytes < threshold && inline.base64 && !inline.downloadUrl)
    assert.ok(download.bytes > threshold && download.downloadUrl && !download.base64)
    const inlineArchive = readTransferBundle(Buffer.from(inline.base64, 'base64'))
    assert.deepEqual(inlineArchive.issues, [])
    assert.deepEqual([...inlineArchive.files.values()], [small])
    const url = new URL(download.downloadUrl, 'http://localhost')
    assert.equal(url.pathname, '/api/dsh-tavern/transfer-export/second.dshtransfer')
    const token = url.searchParams.get('token')
    const expectedFiles = [token, token + '.json'].sort()
    assert.deepEqual((await readdir(root)).sort(), expectedFiles)

    await assert.rejects(rpc.createTransferExport({ exportId: 'bad', selection: { chats: ['first', 'missing'] } }), /对话不存在/)
    assert.equal((await rpc.getTransferExportProgress({ exportId: 'bad' })).running, false)
    assert.deepEqual((await readdir(root)).sort(), expectedFiles)
    await restarted.sweep()

    for (let attempt = 0; attempt < 2; attempt++) {
      const saved = await restarted.take(token)
      assert.equal(saved.filename, download.filename)
      assert.equal(saved.bytes, download.bytes)
      const bundle = await readTransferBundleFile(saved.file)
      try {
        assert.deepEqual(bundle.issues, [])
        const entry = bundle.manifest.parts[0].items[0].entry
        assert.deepEqual(await bundle.files.get(entry), large)
      } finally { await bundle.close() }
    }
    await restarted.sweep(Date.now() + 2 * 60 * 60 * 1000)
    assert.deepEqual(await readdir(root), [])
  })
}
