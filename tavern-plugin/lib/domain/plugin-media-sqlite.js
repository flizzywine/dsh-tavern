import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createDurableFilePromotion } from '../durable-file-promotion.js'
import path from 'node:path'

const empty = () => ({ version: 1, items: [], issued: {} })
const conflict = () => new Error('旧媒体清单已发生变化，请关闭旧版酒馆并核对两份清单')
const schemaVersion = db => db.prepare('PRAGMA user_version').get().user_version
// A database that reports the current version but carries another origin shape was not written by this code.
function originOf(db) {
  if (db.prepare('PRAGMA table_info(origin)').all().map(row => row.name).join(',') !== 'stamp,digest') {
    throw Error('媒体数据库版本不兼容')
  }
  return db.prepare('SELECT stamp, digest FROM origin').get()
}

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

const locks = createDurableFilePromotion()
const retryDigest = Symbol('read migration source')
const hasDatabase = file => (statSync(file, { throwIfNoEntry: false })?.size || 0) > 0

function decode(bytes) {
  const source = bytes?.length ? JSON.parse(bytes.toString('utf8')) : empty()
  assert.equal(source.version, 1)
  assert.ok(Array.isArray(source.items))
  return source
}

function migrate(db, source) {
  db.exec(`CREATE TABLE items(id TEXT PRIMARY KEY NOT NULL, turn INTEGER NOT NULL, owner TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX item_turn ON items(turn);
    CREATE INDEX item_owner ON items(owner);
    CREATE TABLE issued(turn TEXT PRIMARY KEY, keys TEXT NOT NULL);`)
  const insert = db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)')
  for (const item of source.items) insert.run(item.id, item.turn, item.owner, JSON.stringify(item))
  const issue = db.prepare('INSERT INTO issued VALUES (?, ?)')
  for (const [turn, keys] of Object.entries(source.issued || {})) issue.run(turn, JSON.stringify(keys))
  assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, source.items.length)
}

// Keep no idle handles. Each operation closes its transaction and connection before returning.
export function createSqliteMedia(root, store, pathFor) {
  const dbPath = chat => path.join(root, pathFor(chat).replace(/\.json$/, '.sqlite'))

  async function access(chat, write, operation, legacy) {
    const relative = pathFor(chat)
    const file = dbPath(chat)
    const exists = hasDatabase(file)
    if (!write && !exists) return legacy(decode(await store.readBytes(relative)))
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    let bytes, digest
    const stamp = await store.version(relative)
    async function readSource() {
      bytes = await store.readBytes(relative)
      if (await store.version(relative) !== stamp) throw conflict()
      digest = bytes ? createHash('sha256').update(bytes).digest('hex') : ''
    }
    // Publish the first committed transaction as one file; readers see JSON until then.
    const target = exists ? file : file + '.migrating'
    if (!exists) {
      await readSource()
      for (const suffix of ['', '-journal']) await rm(target + suffix, { force: true })
    }
    function transaction() {
      const db = new DatabaseSync(target, { readOnly: !write })
      try {
        db.exec('PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY; PRAGMA mmap_size=0; PRAGMA cache_size=-2048')
        db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
        if (!exists) {
          migrate(db, decode(bytes))
          db.exec('CREATE TABLE origin(stamp TEXT NOT NULL, digest TEXT NOT NULL); PRAGMA user_version=1')
          db.prepare('INSERT INTO origin VALUES (?, ?)').run(stamp, digest)
        } else {
          if (schemaVersion(db) !== 1) throw Error('媒体数据库版本不兼容')
          const origin = originOf(db)
          if (origin.stamp !== stamp) {
            if (digest === undefined) return retryDigest
            if (origin.digest !== digest) throw conflict()
            if (write) db.prepare('UPDATE origin SET stamp=?').run(stamp)
          }
        }
        const result = operation(db)
        db.exec('COMMIT')
        return result
      } finally { db.close() }
    }
    try {
      const result = transaction()
      if (!exists) await rename(target, file)
      if (result !== retryDigest) return result
      await readSource()
      return transaction()
    } catch (error) {
      if (!exists) await rm(target, { force: true })
      throw error
    }
  }

  function use(chat, write, operation, legacy) {
    return write ? locks.withLock(dbPath(chat), () => access(chat, true, operation))
      : access(chat, false, operation, legacy)
  }
  return {
    read: (chat, scope) => use(chat, false, db => load(db, scope), state =>
      scope?.skipItems ? { ...state, items: [] } : state),
    list: (chat, scope) => use(chat, false, db => list(db, scope), state =>
      state.items.filter(item => (scope.itemId === undefined || item.id === scope.itemId)
        && (scope.turn === undefined || item.turn === scope.turn)
        && (scope.owner === undefined || item.owner === scope.owner))),
    turns: chat => use(chat, false, db =>
      db.prepare('SELECT DISTINCT turn FROM items ORDER BY turn').all().map(row => row.turn),
      state => [...new Set(state.items.map(item => item.turn))].sort((a,b) => a-b)),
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
    rebindKeys: (chat, keyMap, maxIssued) => use(chat, true, db => {
      const turns = [...new Set([...keyMap.keys()].map(entry => Number(entry.slice(0, entry.indexOf('\u0000')))))]
        .filter(turn => Number.isSafeInteger(turn) && turn > 0)
      if (!turns.length) return { moved: 0, issued: [] }
      const rows = turns.length <= 500
        ? db.prepare('SELECT id, body FROM items WHERE turn IN (' + turns.map(() => '?').join(', ') + ') ORDER BY rowid').all(...turns)
        : db.prepare('SELECT id, body FROM items ORDER BY rowid').all()
      const updateItem = db.prepare('UPDATE items SET body = ? WHERE id = ?')
      const issuedByTurn = new Map()
      let moved = 0
      for (const row of rows) {
        const item = JSON.parse(row.body)
        const nextKey = keyMap.get(item.turn + '\u0000' + item.key)
        if (!nextKey || nextKey === item.key) continue
        item.key = nextKey
        updateItem.run(JSON.stringify(item), row.id)
        moved += 1
        let keys = issuedByTurn.get(item.turn)
        if (!keys) { keys = new Set(); issuedByTurn.set(item.turn, keys) }
        keys.add(nextKey)
      }
      if (!moved) return { moved: 0, issued: [] }
      const readIssued = db.prepare('SELECT keys FROM issued WHERE turn = ?')
      const writeIssued = db.prepare('INSERT OR REPLACE INTO issued VALUES (?, ?)')
      const issued = []
      for (const [turn, nextKeys] of issuedByTurn) {
        const existingRow = readIssued.get(String(turn))
        let keys = existingRow ? JSON.parse(existingRow.keys) : []
        for (const nextKey of nextKeys) {
          keys = [...keys.filter(entry => entry !== nextKey), nextKey]
          issued.push([turn, nextKey])
        }
        writeIssued.run(String(turn), JSON.stringify(keys.slice(-maxIssued)))
      }
      return { moved, issued }
    }),
    async remove(chat) {
      const file = dbPath(chat)
      await locks.withLock(file, async () => {
        await store.remove(pathFor(chat))
        for (const suffix of ['', '-wal', '-shm', '-journal', '.migrating', '.migrating-journal']) {
          for (let attempt = 0; ; attempt++) {
            try { await rm(file + suffix, {force:true}); break } catch (error) {
              if (attempt >= 4 || !['EBUSY','EPERM','EACCES'].includes(error.code)) throw error
              await delay(25 * (attempt + 1))
            }
          }
        }
      })
    }
  }
}
