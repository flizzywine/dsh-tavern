import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'
import { createUploads } from '../tavern-plugin/lib/domain/uploads.js'
import { createTransferExportStore } from '../tavern-plugin/lib/domain/transfer-store.js'

// The Desktop ends a request whose answer has not begun after five minutes, and a large card packs and encrypts for
// longer. So exportLibraryCard must answer with its progressId while the export still runs, and the result is read
// from cardExportProgress. Kept in its own file so that a change undoing the job cannot take this guard with it.
test('exportLibraryCard answers at once and an in-flight progress request receives the result on completion', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'card-export-long-'))
  const exports = createTransferExportStore({ root: path.join(dir, 'exports') })
  t.after(async () => { exports.close(); await rm(dir, { recursive: true, force: true }) })
  let finish
  const running = new Promise(resolve => { finish = resolve })
  const handlers = createCardHandlers({ uploads: createUploads({ root: dir }), transferExports: exports, str: String,
    async exportCardFile(cardPath, { onProgress }) { onProgress({ done: 1, total: 10, pack: '' }); await running; throw new Error('stopped by the test') } })
  const answered = await Promise.race([
    handlers.exportLibraryCard({ path: 'cards/large.json', progressId: 'long-export-1', waitForCompletion: true }),
    new Promise(resolve => setTimeout(() => resolve('still waiting'), 2000))
  ])
  assert.deepEqual(answered, { progressId: 'long-export-1', waitForCompletion: true }, 'the request must not wait for the export to finish')
  const { progress } = await handlers.cardExportProgress({ progressId: 'long-export-1' })
  assert.equal(progress.stage, 'pack', 'the running export is read by its progressId')
  const pending = handlers.cardExportProgress({ progressId: 'long-export-1', waitForCompletion: true })
  const beforeFinish = await Promise.race([pending, new Promise(resolve => setImmediate(() => resolve('waiting')))])
  assert.equal(beforeFinish, 'waiting')
  finish()
  const completed = await Promise.race([pending, new Promise(resolve => setImmediate(() => resolve(null)))])
  assert.equal(completed?.progress.stage, 'failed', 'the active request is woken by completion without waiting for its deadline')
  assert.equal(handlers.cardExportProgress({ progressId: 'long-export-1' }).progress, null)
})

test('the card export client starts watching immediately and still works with a polling-only host', async () => {
  const code = await readFile(new URL('../tavern-plugin/src/client/pack-transport.js', import.meta.url), 'utf8')
  for (const supportsWaiting of [true, false]) {
    const waits = []
    const runExport = new Function('setTimeout', code + '\nreturn runCardExport')((resume, delay) => {
      waits.push(delay)
      queueMicrotask(resume)
    })
    const result = { filename: '示例.dshcard', downloadUrl: '/test-export' }
    let checks = 0
    const run = await runExport(async (method, args) => {
      if (method === 'exportLibraryCard') {
        assert.equal(args.waitForCompletion, true)
        return supportsWaiting ? { waitForCompletion: true } : { progressId: args.progressId }
      }
      assert.equal(method, 'cardExportProgress')
      assert.equal(args.waitForCompletion, supportsWaiting ? true : undefined)
      checks++
      return { progress: checks === 1 ? { stage: 'pack', done: 1 } : { stage: 'done', result } }
    }, {})
    assert.deepEqual(run, result)
    assert.deepEqual(waits, supportsWaiting ? [] : [500, 500])
  }
})
