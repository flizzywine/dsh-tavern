import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import { inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'

const cli = fileURLToPath(new URL('../bin/check-worldbook-citations.mjs', import.meta.url))

async function run(t, main, reference, ...args) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'citations-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const files = [main, reference].map(book => JSON.stringify(book))
  const names = files.map((_, i) => path.join(directory, `${i}.json`))
  await Promise.all(names.map((name, i) => writeFile(name, files[i])))
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...names, ...args], { encoding: 'utf8' })
  assert.deepEqual(await Promise.all(names.map(name => readFile(name, 'utf8'))), files)
  assert.equal(stderr, '')
  return { status, result: JSON.parse(stdout), directory }
}

test('authoring lookup agrees with play for normalized titles, aliases and self matches', async t => {
  const main = { entries: { 0: { comment: '索引', key: ['段1'], content: '〔出处：段１〕〔出处：段１〕〔出处：旧称〕〔出处：缺页〕' } } }
  const reference = { entries: [
    { comment: '段1', content: '正文', keys: ['旧称'] },
    { comment: '段10', content: '另一段' },
    { comment: '缺页', content: '内容', enabled: false },
    { comment: '旧称', content: '{{user}}' }
  ] }
  const { status, result, directory } = await run(t, main, reference)
  assert.equal(status, 1)
  assert.equal(result.citations, 3)
  assert.equal(result.unique, 2)
  assert.deepEqual(result.problems.map(p => [p.citation, p.kind, p.citedBy]), [['缺页', 'main', ['索引']]])
  const entries = [main, reference].flatMap((book, i) => inspectWorldBookDocument(book).entries.map(e => ({ ...e, ref: `${i}/${e.ref}` })))
  const state = { chat: { sessionId: 'game' }, worldBook: { view: { entries } } }
  const provider = createWorldbookFiles({ directory, load: async () => state })
  for (const [keyword, title] of [['段１', '段1'], ['旧称', '段1'], ['缺页', '索引']]) {
    const read = await provider.readByKeyword({ keyword }, { scope: { session: { id: 'game' } } })
    assert.equal(read.status, 'found')
    assert.equal(read.title, title)
  }
})

test('old books need no rewriting; no citations is not a successful audit', async t => {
  const main = { entries: [{ content: '见《资料·第一章》' }, { enabled: false, content: '见《错误》' }] }
  const reference = { entries: { 0: { comment: '资料·第一章', content: '正文' } } }
  assert.equal((await run(t, main, reference)).status, 1)
  const { status, result } = await run(t, main, reference, '--cite', '见《([^》]+)》')
  assert.equal(status, 0)
  assert.deepEqual(result, { citations: 1, unique: 1, problems: [] })
  const broken = await run(t, { entries: [{ content: '〔出处：遗漏闭括号〔出处：资料·第一章〕' }] }, reference)
  assert.equal(broken.status, 1)
  assert.equal(broken.result.unique, 1)
  assert.equal(broken.result.problems[0].kind, 'invalid')
})

test('reports collisions, invalid markers and candidate truncation', async t => {
  const main = { entries: [{ comment: '重名', content: '〔出处：重名〕〔出处：段〕〔出处：〕〔出处：同名〕' }] }
  const reference = { entries: ['重名', '同名', '同名', ...Array.from({ length: 11 }, (_, i) => `段${i}`)].map(comment => ({ comment, content: '资料' })) }
  const { status, result } = await run(t, main, reference)
  assert.equal(status, 1)
  assert.deepEqual(result.problems.map(p => p.kind), ['mixed', 'too-many', 'invalid', 'candidates'])
})
