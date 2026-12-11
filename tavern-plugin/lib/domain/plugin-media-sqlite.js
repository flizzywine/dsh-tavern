import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const empty = () => ({ version: 1, items: [], issued: {} })
const conflict = () => new Error('旧媒体清单已发生变化，请关闭旧版酒馆并核对两份清单')
const schemaVersion = db => db.prepare('PRAGMA user_version').get().user_version

function list(db, { itemId, turn, owner, skipItems }) {
  if (skipItems) return []
  const filters = [], args = []
  for (const [column, value] of [['id', itemId], ['turn', turn], ['owner', owner]]) {
    if (value === undefined) continue
    filters.push(column + ' = ?')
    args.push(value)
  }
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : ''
  return db.prepare('SELECT body FROM items' + where + ' ORDER BY rowid').all(...args)
    .map(row => JSON.parse(row.body))
}

function load(db, scope) {
  const state = empty()
  state.items = list(db, scope || {})
  const rows = !scope ? db.prepare('SELECT turn, keys FROM issued').all()
    : scope.issueTurn !== undefined ? db.prepare('SELECT turn, keys FROM issued WHERE turn = ?').all(String(scope.issueTurn)) : []
  for (const row of rows) state.issued[row.turn] = JSON.parse(row.keys)
  return state
}

function migrate(db, bytes) {
  const source = bytes ? JSON.parse(bytes.toString('utf8')) : empty()
  assert.equal(source.version, 1)
  assert.ok(Array.isArray(source.items))
  db.exec(`CREATE TABLE items(id TEXT PRIMARY KEY NOT NULL, turn INTEGER NOT NULL, owner TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX item_turn ON items(turn);
    CREATE INDEX item_owner ON items(owner);
    CREATE TABLE issued(turn TEXT PRIMARY KEY, keys TEXT NOT NULL);`)
  const insert = db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)')
  for (const item of source.items) insert.run(item.id, item.turn, item.owner, JSON.stringify(item))
  const issue = db.prepare('INSERT INTO issued VALUES (?, ?)')
  for (const [turn, keys] of Object.entries(source.issued || {})) issue.run(turn, JSON.stringify(keys))
  assert.deepEqual(load(db), { ...source, issued: source.issued || {} })
}

// Keep no idle handles. Each operation closes its transaction and connection before returning.
export function createSqliteMedia(root, store, pathFor) {
  const dbPath = chat => path.join(root, pathFor(chat).replace(/\.json$/, '.sqlite'))

  async function use(chat, write, operation, whenAbsent) {
    const relative = pathFor(chat)
    const file = dbPath(chat)
    const stamp = (await store.version(relative)) || ''
    if (!write && !stamp && !existsSync(file)) return whenAbsent()
    mkdirSync(path.dirname(file), { recursive: true })
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA busy_timeout = 5000')
      const initial = schemaVersion(db)
      if (initial > 2) throw Error('媒体数据库版本不兼容')
      const needsCheck = initial < 2 || db.prepare('SELECT stamp FROM origin').get().stamp !== stamp
      let bytes, digest
      if (needsCheck) {
        bytes = await store.readBytes(relative)
        digest = bytes ? createHash('sha256').update(bytes).digest('hex') : ''
        if (((await store.version(relative)) || '') !== stamp) throw conflict()
      }
      // Never await while holding a SQLite writer lock. Recheck after racing another migrator.
      db.exec(write || needsCheck ? 'BEGIN IMMEDIATE' : 'BEGIN')
      const version = schemaVersion(db)
      if (version === 0 || version === 1) {
        if (version === 0) migrate(db, bytes)
        else {
          // The first local prototype recorded size:mtimeNs:ino, but had no content hash.
          const [, ino, size, time] = stamp.split(':')
          const legacyStamp = stamp ? [size, time, ino].join(':') : ''
          if (db.prepare('SELECT stamp FROM origin').get().stamp !== legacyStamp) throw conflict()
          db.exec('DROP TABLE origin')
        }
        db.exec('CREATE TABLE origin(stamp TEXT NOT NULL, digest TEXT NOT NULL); PRAGMA user_version = 2')
        db.prepare('INSERT INTO origin VALUES (?, ?)').run(stamp, digest)
      } else if (version === 2) {
        const origin = db.prepare('SELECT stamp, digest FROM origin').get()
        if (origin.stamp !== stamp) {
          if (digest === undefined || origin.digest !== digest) throw conflict()
          db.prepare('UPDATE origin SET stamp = ?').run(stamp)
        }
      } else throw Error('媒体数据库版本不兼容')
      const result = operation(db)
      db.exec('COMMIT')
      return result
    } finally { db.close() }
  }

  return {
    read: (chat, scope) => use(chat, false, db => load(db, scope), empty),
    list: (chat, scope) => use(chat, false, db => list(db, scope), () => []),
    turns: chat => use(chat, false, db =>
      db.prepare('SELECT DISTINCT turn FROM items ORDER BY turn').all().map(row => row.turn), () => []),
    update: (chat, change, scope) => use(chat, true, db => {
      const state = load(db, scope)
      const count = scope.countItems ? db.prepare('SELECT COUNT(*) AS n FROM items').get().n : undefined
      const result = change(state, count)
      if (scope.replace) db.exec('DELETE FROM items')
      if (scope.itemId !== undefined) {
        if (state.items.length) {
          db.prepare('UPDATE items SET body = ? WHERE id = ?').run(JSON.stringify(state.items[0]), scope.itemId)
        } else db.prepare('DELETE FROM items WHERE id = ?').run(scope.itemId)
      } else {
        const insert = db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)')
        for (const item of state.items) insert.run(item.id, item.turn, item.owner, JSON.stringify(item))
      }
      const issue = db.prepare('INSERT OR REPLACE INTO issued VALUES (?, ?)')
      for (const [turn, keys] of Object.entries(state.issued)) issue.run(turn, JSON.stringify(keys))
      return result
    }),
    async remove(chat) {
      await store.remove(pathFor(chat))
      rmSync(dbPath(chat), { force: true })
    }
  }
}
