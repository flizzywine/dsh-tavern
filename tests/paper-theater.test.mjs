import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { appendPaperTheater } from '../tavern-plugin/lib/domain/paper-theater.js'

test('纸上剧场仅为当前卡附加原样说明，关闭、清空选择或版本不兼容时立即停用', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'paper-theater-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = 'cards/雾港.json'
  const filename = join(dir, createHash('sha256').update(path).digest('hex') + '.json')
  const prompt = '纸上剧场\n【火漆信｜标题｜正文｜落款】  {{user}}'
  const settings = { version: 1, enabled: true, prompt }
  const base = { name: 'story', text: '正文' }
  const read = async (card = path, root = dir) => {
    const assembly = { sections: [base] }
    await appendPaperTheater(assembly, card, root)
    return assembly.sections
  }
  assert.deepEqual(await read(), [base])
  await writeFile(filename, JSON.stringify(settings))
  assert.deepEqual(await read(), [base, { name: 'tavern:paper-theater', text: prompt, interpolate: false }])
  assert.deepEqual(await read('other/雾港.json'), [base])
  assert.deepEqual(await read(path, ''), [base])
  for (const update of [{ enabled: false }, { prompt: '' }, { version: 2 }]) {
    await writeFile(filename, JSON.stringify({ ...settings, ...update }))
    assert.deepEqual(await read(), [base])
  }
})
