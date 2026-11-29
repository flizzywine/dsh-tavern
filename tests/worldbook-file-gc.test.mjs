import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createWorldbookFileStore, worldbookFileDigest } from '../tavern-plugin/lib/domain/worldbook-file-store.js'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'

const DAY = 86_400_000
async function tempRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-wb-gc-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}
const exists = file => fs.access(file).then(() => true, () => false)
async function generation(store, seed, label, { at, files = [['a.md', seed]] } = {}) {
  const key = worldbookFileDigest(seed)
  await store.assign(key, label, { versioned: true })
  const dir = await store.sync(key, new Map(files))
  if (at !== undefined) await fs.utimes(path.join(dir, '.scope-id'), new Date(at), new Date(at))
  return { key, name: path.basename(dir) }
}

test('collect retires stale generations, keeps the newest of each label, recent ones and directories that are not ours', async t => {
  const root = await tempRoot(t), now = Date.now()
  const writer = createWorldbookFileStore(root)
  const d1 = await generation(writer, 'd1', '书·动态快照', { at: now - 10 * DAY })
  const d2 = await generation(writer, 'd2', '书·动态快照', { at: now - 9 * DAY })
  const d3 = await generation(writer, 'd3', '书·动态快照', { at: now - 8 * DAY })
  const d4 = await generation(writer, 'd4', '书·动态快照', { at: now - 3_600_000 })
  const d5 = await generation(writer, 'd5', '书·动态快照', { at: now - 2 * 3_600_000 })
  const s1 = await generation(writer, 's1', '书', { at: now - 10 * DAY, files: [['x.md', '旧'], ['y/z.md', '旧']] })
  const s2 = await generation(writer, 's2', '书', { at: now - 5 * DAY })
  const lone = await generation(writer, 'lone', '别的卡', { at: now - 30 * DAY })
  await fs.mkdir(path.join(root, '卡自带目录'))
  await fs.writeFile(path.join(root, '卡自带目录', 'note.md'), '不是派生资料')
  await fs.mkdir(path.join(root, '.staging-0123456789abcdef0123-dead'))
  await fs.writeFile(path.join(root, '.staging-0123456789abcdef0123-dead', 'half.md'), '中断的发布')

  // A restarted host: nothing resolved in this process yet.
  const store = createWorldbookFileStore(root)
  const result = await store.collect({ now })
  assert.deepEqual(result.removed.sort(), [d1.name, d2.name, d3.name, s1.name].sort())
  assert.deepEqual(result.skipped, [])
  assert.equal(result.kept, 4) // 卡自带目录不是我们生成的，不计入
  for (const kept of [d4, d5, s2, lone]) assert.equal(await exists(path.join(root, kept.name)), true, kept.name)
  assert.equal(await exists(path.join(root, '卡自带目录', 'note.md')), true)
  assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('.')), [])
})

test('a generation a game resolved recently is kept even with zero retention', async t => {
  const root = await tempRoot(t), now = Date.now()
  const writer = createWorldbookFileStore(root)
  const old = await generation(writer, 'old', '书·动态快照', { at: now - 10 * DAY })
  const idle = await generation(writer, 'idle', '书·动态快照', { at: now - 9 * DAY })
  await generation(writer, 'new', '书·动态快照', { at: now + 3_600_000 })

  const store = createWorldbookFileStore(root)
  await store.assign(old.key, '书·动态快照', { versioned: true })
  const { removed } = await store.collect({ now: Date.now(), retainMs: 0 })
  assert.deepEqual(removed, [idle.name])
  assert.equal(await exists(path.join(root, old.name)), true)
})

test('resolving an existing generation after a restart refreshes its last-use mark', async t => {
  const root = await tempRoot(t), now = Date.now()
  const writer = createWorldbookFileStore(root)
  const back = await generation(writer, 'back', '书·动态快照', { at: now - 10 * DAY })
  await generation(writer, 'latest', '书·动态快照', { at: now })

  const restarted = createWorldbookFileStore(root)
  await restarted.assign(back.key, '书·动态快照', { versioned: true })
  const mark = (await fs.stat(path.join(root, back.name, '.scope-id'))).mtimeMs
  assert.ok(now - mark < DAY, 'last-use mark was refreshed')
  // A later host (no in-process memory) still keeps it inside the retention window.
  assert.deepEqual((await createWorldbookFileStore(root).collect({ now: now + 60_000 })).removed, [])
})

test('a collected generation is rebuilt from the game state when that state comes back', async t => {
  const root = await tempRoot(t)
  const agent = { session: { id: 'game' } }
  const book = content => ({ view: { entries: [{ ref: 'a', title: '港口', content }] } })
  const state = { chat: { sessionId: 'game', cardPath: '江湖.json', worldbookStrategy: 'native-skills' }, worldBook: book('第一版') }
  const files = createWorldbookFiles({ directory: root, load: async scope => scope === agent ? state : null })
  const lookup = { scope: agent }

  const first = (await files.listFiles({}, lookup)).files[0]
  state.worldBook = book('第二版')
  const second = (await files.listFiles({}, lookup)).files[0]
  assert.notEqual(path.dirname(first.path), path.dirname(second.path))
  // Only the current generation is readable, before and after collection.
  assert.equal(await files.authorizeRead(first.path, lookup), false)
  // This process resolved it moments ago, so only a zero window lets it go.
  const { removed } = await files.collect({ now: Date.now() + 1, graceMs: 0, retainMs: 0 })
  assert.deepEqual(removed, [path.basename(path.dirname(first.path))])
  assert.equal(await files.readResource(second.path, lookup), '# 港口\n\n第二版\n')

  // Rolling the game back to the first state regenerates its files.
  state.worldBook = book('第一版')
  const again = (await files.listFiles({}, lookup)).files[0]
  assert.equal(await files.readResource(again.path, lookup), '# 港口\n\n第一版\n')
})

test('automatic collection is opt-in and spaced by the interval', async t => {
  const root = await tempRoot(t), now = Date.now()
  const writer = createWorldbookFileStore(root)
  const stale = await generation(writer, 'stale', '书', { at: now - 10 * DAY })
  await generation(writer, 'fresh', '书', { at: now })

  const manual = createWorldbookFileStore(root)
  manual.collectSoon()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(await exists(path.join(root, stale.name)), true, 'stores without a collection policy never sweep')

  const warnings = [], reports = []
  const host = createWorldbookFileStore(root, { collection: { startDelayMs: 0, intervalMs: 60_000 },
    report: result => reports.push(result), warn: message => warnings.push(message) })
  t.after(() => host.dispose())
  host.collectSoon()
  await new Promise(resolve => setTimeout(resolve, 10))
  await host.dispose()
  assert.equal(await exists(path.join(root, stale.name)), false)
  assert.deepEqual(reports, [{ removed: [stale.name], kept: 1, skipped: [] }])
  assert.deepEqual(warnings, [])
})
