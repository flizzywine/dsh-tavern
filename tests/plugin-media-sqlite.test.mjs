import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises'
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
  await assert.rejects(media.issue(chat, 7, 'new'), /UNIQUE/)
  await assert.rejects(readFile(file.replace(/\.json$/, '.sqlite')), {code:'ENOENT'})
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


test('legacy reads never migrate; empty and malformed input, fork and removal retain their contracts', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'media-read-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const store = createProfileDataStore({ dataRoot })
  const media = createPluginMedia({ dataRoot, store })
  const chatId = 'game', owner = 'artist'
  const json = path.join(dataRoot, media.pathFor(chatId))
  const sqlite = json.replace(/\.json$/, '.sqlite')
  await mkdir(path.dirname(json))
  await writeFile(json, '')
  assert.equal(await media.snapshot(chatId), null)
  assert.deepEqual(await media.turns(chatId), [])
  await writeFile(json, '{')
  await assert.rejects(media.snapshot(chatId), SyntaxError)
  await assert.rejects(media.issue(chatId, 1, 'version'), SyntaxError)
  assert.deepEqual(await readdir(path.dirname(json)), [path.basename(json)])
  await writeFile(json, '')
  const item = await media.attach({ chatId, owner, sessionId: 's', turn: 1, key: 'v', currentKey: 'v', item: {kind:'image',status:'pending'} })
  const ref = id => ({ attachmentId:id,mediaType:'image/png' })
  for (const id of ['a','b']) await media.patch({chatId, owner, itemId:item.id, changes:{status:'ready',attachment:ref(id)}})
  assert.equal((await media.removeVersion({chatId,itemId:item.id})).attachment.attachmentId,'a')
  assert.equal(await media.find(chatId, undefined), null)
  const keyMap = new Map([['1\0v','fork-key']])
  assert.equal(await media.copyForFork({sourceChatId:chatId,targetChatId:'fork',targetSessionId:'fork-session',keyMap}),1)
  assert.equal((await media.snapshot('fork')).items[0].key,'fork-key')
  const target = await media.snapshot(chatId)
  assert.equal(await media.importInto({source:target,targetChatId:'import',targetSessionId:'import-session',keyMap}),1)
  assert.equal((await media.snapshot('import')).items[0].attachment.attachmentId,'a')
  assert.equal(await media.remove({chatId,owner,itemId:item.id}),true)
  for (const suffix of ['-wal','-shm','-journal']) await writeFile(sqlite+suffix,'')
  await media.removeChat(chatId)
  assert.ok(!(await readdir(path.dirname(json))).some(name=>name.startsWith(path.basename(sqlite,'.sqlite'))))
})

test('a database whose origin table has another shape is refused and left untouched', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'media-shape-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const media = createPluginMedia({ dataRoot, store: createProfileDataStore({ dataRoot }) })
  const chatId = 'game'
  const json = path.join(dataRoot, media.pathFor(chatId))
  const sqlite = json.replace(/\.json$/, '.sqlite')
  await mkdir(path.dirname(json))
  await writeFile(json, JSON.stringify({ version: 1, items: [], issued: {} }))
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(sqlite)
  db.exec(`CREATE TABLE items(id TEXT PRIMARY KEY NOT NULL, turn INTEGER NOT NULL, owner TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE issued(turn TEXT PRIMARY KEY, keys TEXT NOT NULL);
    CREATE TABLE origin(stamp TEXT NOT NULL); PRAGMA user_version=1`)
  db.prepare('INSERT INTO origin VALUES (?)').run('anything')
  db.close()
  await assert.rejects(media.snapshot(chatId), /版本不兼容/)
  await assert.rejects(media.attach({ chatId, owner: 'artist', sessionId: 's', turn: 1, key: 'v', currentKey: 'v', item: { kind: 'image', status: 'pending' } }), /版本不兼容/)
  assert.deepEqual(await readdir(path.dirname(json)), [path.basename(json), path.basename(sqlite)].sort())
  const check = new DatabaseSync(sqlite, { readOnly: true })
  assert.equal(check.prepare('SELECT count(*) AS n FROM items').get().n, 0)
  assert.equal(check.prepare('SELECT count(*) AS n FROM origin').get().n, 1)
  check.close()
})
