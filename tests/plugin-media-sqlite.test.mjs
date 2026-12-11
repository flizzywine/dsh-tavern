import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createPluginMedia } from '../tavern-plugin/lib/domain/plugin-media.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'

test('identical restored JSON keeps post-migration edits; conflicting JSON remains recoverable', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'media-sqlite-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const store = createProfileDataStore({ dataRoot })
  const open = () => createPluginMedia({ dataRoot, store, maxItems: 4 })
  const media = open(), chat = 'game'
  const file = path.join(dataRoot, media.pathFor(chat))
  const items = [9, 2, 9].map((turn, i) => ({ id: String(i), turn, key: 'v1', owner: 'art', kind: 'image', status: 'pending' }))
  const source = { version: 1, issued: { 9: ['v1'] }, items }
  await mkdir(path.dirname(file))
  await writeFile(file, JSON.stringify(source))
  assert.deepEqual(await media.snapshot(chat), source)
  const input = { chatId: chat, sessionId: 'session', owner: 'art', turn: 5, key: 'v2', currentKey: 'v2', item: {kind: 'image', status: 'pending'} }
  const added = await media.attach(input)
  await assert.rejects(media.attach(input), /4 项/)
  const expected = await media.snapshot(chat)
  assert.deepEqual(await open().turns(chat), [2, 5, 9])
  const bytes = await readFile(file)
  await utimes(file, 1, 1)
  assert.deepEqual(await open().find(chat, added.id), added)
  await writeFile(file + '.restored', bytes)
  await rename(file + '.restored', file)
  assert.deepEqual(await open().snapshot(chat), expected)
  await writeFile(file, JSON.stringify({...source, items: []}))
  await assert.rejects(open().attach(input), /旧媒体清单/)
  await writeFile(file, bytes)
  assert.deepEqual(await open().snapshot(chat), expected)
})

test('migration rolls back on duplicate IDs and concurrent retries keep both new records', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'media-migrate-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const open = () => createPluginMedia({ dataRoot, store: createProfileDataStore({dataRoot}) })
  const media = open(), chat = 'game'
  const file = path.join(dataRoot, media.pathFor(chat))
  const item = {id: 'old', turn: 3, key: 'v1', owner: 'art', kind: 'image', status: 'pending'}
  const source = {version: 1, items: [item, item], issued: {}}
  await mkdir(path.dirname(file))
  await writeFile(file, JSON.stringify(source))
  await assert.rejects(media.snapshot(chat), /UNIQUE/)
  assert.deepEqual(JSON.parse(await readFile(file)), source)
  source.items.pop()
  await writeFile(file, JSON.stringify(source))
  const input = {chatId: chat, sessionId: 'session', owner: 'art', turn: 4, key: 'v2', currentKey: 'v2', item: {kind:'image',status:'pending'}}
  const added = await Promise.all([media.attach(input), open().attach(input)])
  const snapshot = await open().snapshot(chat)
  assert.deepEqual(snapshot.items[0], item)
  assert.deepEqual(new Set(snapshot.items.map(row=>row.id)), new Set([item.id, ...added.map(row=>row.id)]))
  assert.equal(snapshot.items.length, 3)
  assert.deepEqual(await open().turns(chat), [3, 4])
})
