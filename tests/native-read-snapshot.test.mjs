import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIncrementalJsonState, createDecodedJsonCache } from '../tavern-plugin/lib/domain/incremental-json-state.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'

function storeOf() {
  const blocks = new Map(), counter = { reads: 0 }
  return {
    counter,
    write: async value => { const json = JSON.stringify(value), ref = createHash('sha256').update(json).digest('hex'); blocks.set(ref, json); return ref },
    read: async ref => { counter.reads++; return JSON.parse(blocks.get(ref)) }
  }
}
const floor = index => ({ role: 'assistant', turn: index, text: 'x'.repeat(5000) + index, swipes: ['a' + index, 'b' + index], swipeId: 1,
  variables: [{ stat_data: { gold: index, bag: Array.from({ length: 40 }, (_, i) => ({ item: 'i' + i, n: i })) }, schema: {} }] })

test('a decoded record answers pointer, field, type and size reads like its stored index, without storage reads', async () => {
  const backing = storeOf()
  const cached = createIncrementalJsonState({ ...backing, decodedCacheBytes: 64 * 1024 * 1024, shareSubtrees: true })
  const plain = createIncrementalJsonState(storeOf())
  const root = await cached.create(floor(7))
  await plain.create(floor(7))
  const fields = ['/role', '/swipes/1', '/variables/0/stat_data/bag', '/missing']
  const expected = { get: await Promise.all(fields.map(path => plain.get(root, path))),
    fields: await plain.getFields(root, fields), omitted: await plain.getFields(root, ['/variables'], ['/variables/0/schema']),
    star: await plain.getFields(root, ['/swipes/*']), type: await plain.type(root, '/variables/0/stat_data'), size: await plain.size(root, '/variables/0/stat_data/bag') }
  await cached.get(root)
  backing.counter.reads = 0
  assert.deepEqual(await Promise.all(fields.map(path => cached.get(root, path))), expected.get)
  assert.deepEqual(await cached.getFields(root, fields), expected.fields)
  assert.deepEqual(await cached.getFields(root, ['/variables'], ['/variables/0/schema']), expected.omitted)
  assert.deepEqual(await cached.getFields(root, ['/swipes/*']), expected.star)
  assert.equal(await cached.type(root, '/variables/0/stat_data'), expected.type)
  assert.equal(await cached.size(root, '/variables/0/stat_data/bag'), expected.size)
  assert.equal(backing.counter.reads, 0)
  // Same validation as the stored path, and every answer is the caller's own copy.
  await assert.rejects(cached.get(root, '/swipes/9'), /Array index out of range/)
  await assert.rejects(cached.size(root, '/role'), /Expected container/)
  const bag = await cached.get(root, '/variables/0/stat_data/bag')
  bag[0].item = 'changed'
  assert.equal((await cached.get(root, '/variables/0/stat_data/bag/0/item')), 'i0')
})

test('decoded records are budgeted at the UTF-16 size of their JSON', () => {
  const value = { text: 'y'.repeat(10000) }, json = JSON.stringify(value).length
  const cache = createDecodedJsonCache(json * 3)
  cache.remember('ref', value)
  assert.deepEqual(cache.get('ref')?.value, value)
})

test('repeated reads of one save decode its floors once and a new revision decodes only what changed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-read-snapshot-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  // A separate writer: the reader's caches start cold and only ever see what it read itself.
  const writer = createChatJournalStore({ dataRoot: root, newConversations: true })
  const io = [], reader = createChatJournalStore({ dataRoot: root, onNativeIO: e => io.push(e) })
  await writer.update('a', () => ({ id: 'a', sessionId: 's', _storageRevision: 1, messages: Array.from({ length: 40 }, (_, i) => floor(i)) }))
  const records = () => io.filter(e => e.kind === 'read' && e.type === 'record').length
  const window = () => reader.readWindow('a', { limit: 48, fields: ['id'] })
  io.length = 0
  const first = await window()
  const cold = records()
  assert.ok(cold > 0)
  io.length = 0
  assert.deepEqual(await window(), first)
  assert.equal(records(), 0)
  await writer.update('a', chat => ({ ...chat, _storageRevision: 2, messages: [...chat.messages, floor(40)] }))
  io.length = 0
  const next = await window()
  assert.equal(next.chat.messages.length, 41)
  assert.deepEqual(next.chat.messages.slice(0, 40), first.chat.messages)
  assert.ok(records() * 10 < cold, `at most the new floor is decoded (${records()} of ${cold})`)
})
