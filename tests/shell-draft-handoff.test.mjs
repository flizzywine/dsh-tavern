import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { sourceFunction } from './fixtures/source-function.mjs'

test('升级时只导入当前会话的旧草稿，不覆盖新输入、不重发', () => {
  const source = readFileSync(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const key = 'dsh-tavern.mobile.drafts.v1'
  const store = new Map([[key, JSON.stringify([['a', '草稿一'], ['b', '草稿二']])]])
  const restore = runInNewContext('(' + sourceFunction(source, 'restoreSavedTavernDraft') + ')', {
    sessionStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
  })
  const writes = []
  const input = { setDraft: value => writes.push(value) }
  restore('b', '当前输入', input)
  restore('a', '', { setDraft() { throw Error('尚未就绪') } })
  restore('a', '', input)
  restore('a', '', input)
  assert.deepEqual(writes, ['草稿一'])
  assert.deepEqual(JSON.parse(store.get(key)), [['b', '草稿二']])
  restore('b', '', input)
  assert.deepEqual(writes, ['草稿一', '草稿二'])
  assert.equal(store.size, 0)
})
