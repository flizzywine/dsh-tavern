import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { transform } from 'esbuild'

test('仅在切换时暂存每局草稿，返回只恢复一次，发送未结束时禁止交接', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/ui/mobile/Drafts.ts', import.meta.url), 'utf8')
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' })
  const store = new Map()
  const { Drafts } = runInNewContext(code + '\nmodule.exports', { module: {}, sessionStorage: {
    setItem: (key, value) => store.set(key, value), getItem: key => store.get(key), removeItem: key => store.delete(key),
  } })
  const drafts = new Drafts()
  drafts.edit('a', '草稿一')
  drafts.edit('b', '草稿二')
  assert.equal(store.size, 0)
  const sending = drafts.send('a', async () => { throw Error('送达状态未知') })
  assert.throws(() => drafts.saveForReturn(), /正在发送/)
  await sending
  drafts.saveForReturn()
  const restored = new Drafts()
  restored.restore()
  assert.equal(restored.get('a').text, '草稿一')
  assert.equal(restored.get('b').text, '草稿二')
  assert.equal(restored.get('a').pending, '')
  assert.equal(store.size, 0)
})
