import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync, spawn } from 'node:child_process'
import { on, once } from 'node:events'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import vm from 'node:vm'

import { createStCompatStorage, resolveSafePath, sanitizeFilename } from '../tavern-plugin/lib/st-compat/storage.js'
import { failWorldbookPromotion } from './fixtures/worldbook-write-control.mjs'
import { deepMergeCharacterAttributes, UNSET_SENTINEL } from '../tavern-plugin/lib/st-compat/characters-handler.js'
import {
  createStCompatGateway,
  DEPRECATED_ROUTE_ALIASES,
  registerStCompatGatewayRoutes,
  ST_COMPAT_MOUNT_EXACT,
  ST_COMPAT_MOUNT_PREFIXES,
} from '../tavern-plugin/lib/st-compat/http-gateway.js'
import { registerTavernHttpRoutes } from '../tavern-plugin/lib/http/routes.js'
import { cardContentDigest } from '../tavern-plugin/lib/domain/play-card-snapshots.js'
import { createHelperWorldbookHost } from './fixtures/helper-worldbook-host.mjs'
import { createTavernRegexSettings } from '../tavern-plugin/lib/domain/regex-settings.js'
import { prepareWorldBookRecall } from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createTavernExtensionSettings } from '../tavern-plugin/lib/domain/tavern-extension-settings.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createScriptCardUpdate } from '../tavern-plugin/lib/domain/script-card-update.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function createMockResponse() {
  const chunks = []
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      cb()
    },
  })
  res.statusCode = 0
  res.headers = {}
  res.headersSent = false
  res.writeHead = (status, headers = {}) => {
    if (res.headersSent) {
      throw Object.assign(new Error('Cannot set headers after they are sent to the client'), {
        code: 'ERR_HTTP_HEADERS_SENT',
      })
    }
    res.headersSent = true
    res.statusCode = status
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = v
    }
  }
  res.getBuffer = () => Buffer.concat(chunks)
  res.getText = () => Buffer.concat(chunks).toString('utf8')
  res.getJson = () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return res
}

async function dispatchHttp(gateway, { method = 'POST', url, headers = {}, body } = {}) {
  let rawBody = Buffer.alloc(0)
  const reqHeaders = { ...headers }
  if (Buffer.isBuffer(body)) {
    rawBody = body
  } else if (typeof body === 'string') {
    rawBody = Buffer.from(body, 'utf8')
  } else if (body !== undefined) {
    rawBody = Buffer.from(JSON.stringify(body), 'utf8')
    if (!reqHeaders['content-type']) reqHeaders['content-type'] = 'application/json'
  }
  const req = Readable.from(rawBody.length ? [rawBody] : [])
  req.method = method
  req.url = url
  req.headers = Object.fromEntries(Object.entries(reqHeaders).map(([k, v]) => [k.toLowerCase(), v]))
  const res = createMockResponse()
  const handled = await gateway.handleRequest(req, res)
  return { handled, status: res.statusCode, headers: res.headers, res }
}

function createFixtureHost(dataRoot) {
  const cards = new Map()
  const covers = new Map()
  const lockEvents = []
  const heldCards = new AsyncLocalStorage()
  let lockChain = Promise.resolve()

  const initialCard = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Alice',
      description: 'Original desc',
      personality: 'Kind',
      scenario: 'Library',
      first_mes: 'Hello!',
      alternate_greetings: ['Alt 1', 'Alt 2'],
      tags: ['fantasy', 'slice-of-life'],
      creator: 'Original creator',
      character_version: '1.0',
      extensions: {
        world: 'AliceWorld',
        dsh_tavern: { assetBindings: { boundPackIds: ['pack-1'] }, protected: true },
        regex_scripts: [{ id: 'r1', scriptName: 'OldRegex', findRegex: 'a', replaceString: 'b' }],
        nested: { keep: 1, change: 'old', removeMe: 'bye' },
      },
      character_book: {
        name: 'AliceWorld',
        entries: [{ id: 0, keys: ['magic'], content: 'Old lore', enabled: true, insertion_order: 100 }],
      },
    },
  }
  cards.set('cards/alice.json', { meta: { id: 'card-alice' }, raw: structuredClone(initialCard) })
  covers.set('cards/alice.json', TINY_PNG)

  const chats = new Map()
  const initialSnap = structuredClone(initialCard.data)
  chats.set('session-1', {
    id: 'chat-1',
    sessionId: 'session-1',
    title: 'Alice Chat 1',
    cardPath: 'cards/alice.json',
    cardName: 'Alice',
    _storageRevision: 3,
    cardDefinitionSnapshot: initialSnap,
    cardContentDigest: cardContentDigest(initialSnap),
    createdAt: Date.now() - 10000,
    updatedAt: Date.now(),
    messages: [
      { role: 'assistant', name: 'Alice', content: 'Welcome to the library!', createdAt: Date.now() - 5000 },
      { role: 'user', name: 'Hero', content: 'Hello Alice!', createdAt: Date.now() - 2000 },
    ],
  })

  const worldBooks = new Map()
  worldBooks.set('AliceWorld', {
    entries: {
      0: { uid: 0, key: ['magic'], content: 'Old lore', comment: 'Magic', disable: false, order: 100 },
    },
  })

  const withCardLock = async (id, fn) => {
    const outer = heldCards.getStore() || new Set()
    if (outer.has(id)) {
      throw Object.assign(new Error('Card lock reentry'), { code: 'LOCK_REENTRY' })
    }
    lockEvents.push(`enter:${id}`)
    const run = lockChain.then(() => heldCards.run(new Set([...outer, id]), fn))
    lockChain = run.catch(() => {})
    try {
      return await run
    } finally {
      lockEvents.push(`exit:${id}`)
    }
  }

  const updateCard = async (cardPath, patch, _rev, rawOperations) => {
    const apply = async () => {
      const entry = cards.get(cardPath)
      if (!entry) throw new Error('Card not found')
      const raw = structuredClone(entry.raw)
      if (!raw.data) raw.data = {}
      if (patch && typeof patch === 'object') {
        Object.assign(raw.data, structuredClone(patch))
      }
      if (Array.isArray(rawOperations)) {
        for (const op of rawOperations) {
          if (op.path.startsWith('/data/')) {
            const key = op.path.slice('/data/'.length)
            if (op.op === 'delete') delete raw.data[key]
            else raw.data[key] = structuredClone(op.value)
          }
        }
      }
      entry.raw = raw
      return { changed: true, card: { path: cardPath, name: raw.data.name } }
    }
    const cardId = cards.get(cardPath)?.meta?.id
    return cardId ? await withCardLock(cardId, apply) : await apply()
  }

  const patchChat = async (chatId, expectedRev, changes) => {
    for (const chat of chats.values()) {
      if (chat.id !== chatId) continue
      assert.equal(chat._storageRevision, expectedRev, 'expected revision match')
      for (const c of changes) {
        if (c.op === 'set' && c.path.length === 1) {
          chat[c.path[0]] = structuredClone(c.value)
        }
      }
      chat._storageRevision += 1
      return { id: chat.id, _storageRevision: chat._storageRevision }
    }
    return null
  }

  const fetchCalls = []
  const mockFetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body })
    if (String(url).endsWith('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: 'custom-gpt-4o', object: 'model' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (String(url).endsWith('/chat/completions')) {
      const parsed = JSON.parse(String(init.body || '{}'))
      if (parsed.stream) {
        const sse = [
          'data: {"id":"cmpl-1","choices":[{"index":0,"delta":{"content":"Hello "}}]}\n\n',
          'data: {"id":"cmpl-1","choices":[{"index":0,"delta":{"content":"SSE!"}}]}\n\n',
          'data: [DONE]\n\n',
        ].join('')
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      return new Response(
        JSON.stringify({
          id: 'cmpl-json',
          object: 'chat.completion',
          model: parsed.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'Custom proxy reply' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (String(url).includes('example.test/asset.mp3')) {
      return new Response(Buffer.from('ID3-AUDIO-BYTES'), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
    }
    return new Response(JSON.stringify({ proxiedUrl: String(url), method: init.method || 'GET', echo: init.body ? Buffer.from(init.body).toString('utf8') : '' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'X-Upstream-Echo': 'yes' },
    })
  }

  const mockPublicDnsLookup = async () => [{ address: '93.184.216.34', family: 4 }]

  const gateway = createStCompatGateway({
    dataRoot,
    dnsLookup: mockPublicDnsLookup,
    listCards: async () => Array.from(cards.entries()).map(([p, v]) => ({ path: p, name: v.raw.data.name, createdAt: 1000, updatedAt: 2000 })),
    readCardWorkspace: async p => cards.get(p),
    presentCardText: async p => (cards.has(p) ? { document: structuredClone(cards.get(p).raw) } : null),
    updateCard,
    importCard: async payload => {
      const doc = payload.text ? JSON.parse(payload.text) : { spec: 'chara_card_v3', data: { name: payload.name.replace(/\.\w+$/, '') } }
      const p = `cards/${sanitizeFilename(doc.data?.name || 'imported')}.json`
      cards.set(p, { meta: { id: `card-${p}` }, raw: doc })
      return { card: { path: p, name: doc.data?.name || 'imported' } }
    },
    deleteCard: async p => { cards.delete(p); return { ok: true } },
    duplicateCard: async p => {
      const src = cards.get(p)
      const copyPath = p.replace(/\.json$/, '-copy.json')
      const cloned = structuredClone(src.raw)
      cloned.data.name = `${cloned.data.name} Copy`
      cards.set(copyPath, { meta: { id: `card-${copyPath}` }, raw: cloned })
      return { card: { path: copyPath, name: cloned.data.name } }
    },
    setCardCover: async (p, buf) => { covers.set(p, buf) },
    readCardImage: async p => covers.get(p) || null,
    withCardLock,
    chatForSession: async sid => chats.get(sid) || null,
    patchChat,
    listSessions: async () => Array.from(chats.values()).map(c => ({
      id: c.id,
      sessionId: c.sessionId,
      title: c.title,
      cardPath: c.cardPath,
      cardName: c.cardName,
      messageCount: c.messages.length,
      lastMessage: c.messages.at(-1)?.content || '',
      updatedAt: c.updatedAt,
    })),
    listWorldBooks: async () => Array.from(worldBooks.keys()),
    getWorldBook: async name => worldBooks.get(name) || null,
    saveWorldBook: async (name, data) => { worldBooks.set(name, structuredClone(data)); return true },
    deleteWorldBook: async name => worldBooks.delete(name),
    importWorldBook: async (name, data) => { worldBooks.set(name, structuredClone(data)); return true },
    fetchImpl: mockFetch,
    getModelCatalog: async () => [{ id: 'dsh-deepseek-v3', name: 'DeepSeek V3' }],
    fallbackGenerate: async ({ messages }) => ({ text: `DSH fallback for ${messages.length} msgs`, model: 'dsh-deepseek-v3' }),
  })

  return { gateway, cards, covers, chats, worldBooks, lockEvents, fetchCalls }
}

test('storage prevents path traversal and sanitizes filenames', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-storage-'))
  try {
    const storage = createStCompatStorage({ dataRoot: dir })
    assert.throws(() => resolveSafePath(storage.rootDir, '../escape.txt'), { code: 'PATH_TRAVERSAL' })
    assert.throws(() => resolveSafePath(storage.rootDir, 'a/../../escape.txt'), { code: 'PATH_TRAVERSAL' })
    assert.throws(() => resolveSafePath(storage.rootDir, '/etc/passwd'), { code: 'INVALID_PATH' })
    assert.throws(() => resolveSafePath(storage.rootDir, 'bad\0file'), { code: 'INVALID_PATH' })
    assert.equal(sanitizeFilename('a/b:c*?.png'), 'a_b_c__.png')

    await storage.writeJson('settings.json', { theme: 'dark', count: 1 })
    assert.deepEqual(await storage.readJson('settings.json', {}), { theme: 'dark', count: 1 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('version-checked file deletion requires a read of the current file even when the bytes match', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-file-identity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storage = createStCompatStorage({ dataRoot: dir })
  const filename = 'Notes.json'
  const write = () => storage.updateJson('worldinfo/' + filename, null, () => ({ entries: {} }), { returnFileVersion: true })
  const original = await write()
  const first = await storage.readBinary('worldinfo', filename, { versioned: true })
  assert.equal(first.version, original.version)
  const replacement = await write()
  assert.notEqual(replacement.version, original.version)
  await assert.rejects(storage.deleteBinary('worldinfo', filename, { expectedVersion: original.version }), { status: 409 })
  const fresh = await storage.readBinary('worldinfo', filename, { versioned: true })
  assert.deepEqual(fresh.bytes, first.bytes)
  assert.equal(fresh.version, replacement.version)
  assert.equal(await storage.deleteBinary('worldinfo', filename, { expectedVersion: fresh.version }), true)
  assert.equal(await storage.readBinary('worldinfo', filename), null)
})

test('characters: all 13 routes, merge-attributes semantics, dsh_tavern protection, and snapshot sync', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-chars-'))
  try {
    const host = createFixtureHost(dir)
    const { gateway, cards, chats, lockEvents } = host

    // Unit-check deepMergeCharacterAttributes directly (including JSON-parsed own __proto__ key)
    const patchWithProto = Object.assign(
      JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":true}}'),
      { a: { y: 9, z: 3, del: UNSET_SENTINEL }, arr: ['replaced'], keep: undefined, nulled: null },
    )
    const merged = deepMergeCharacterAttributes(
      { a: { x: 1, y: 2, del: 'gone' }, arr: [1, 2, 3], keep: 'yes' },
      patchWithProto,
    )
    assert.deepEqual(merged, { a: { x: 1, y: 9, z: 3 }, arr: ['replaced'], keep: 'yes', nulled: null })
    assert.equal(({}).polluted, undefined)

    // 1. /api/characters/all
    const allRes = await dispatchHttp(gateway, { url: '/api/characters/all', body: {} })
    assert.equal(allRes.status, 200)
    assert.equal(allRes.res.getJson().length, 1)
    assert.equal(allRes.res.getJson()[0].name, 'Alice')

    // 2. /api/characters/get
    const getRes = await dispatchHttp(gateway, {
      url: '/api/characters/get',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: { avatar_url: 'Alice.png' },
    })
    assert.equal(getRes.status, 200)
    assert.equal(getRes.res.getJson().data.description, 'Original desc')

    // 3. /api/characters/merge-attributes (plain object merge + array whole replace + UNSET + dsh_tavern protection + prototype pollution + snapshot sync)
    const revBefore = chats.get('session-1')._storageRevision
    const mergeRes = await dispatchHttp(gateway, {
      url: '/api/characters/merge-attributes',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: {
        avatar: 'Alice.png',
        data: {
          description: 'Updated desc',
          alternate_greetings: ['Only One'],
          extensions: {
            dsh_tavern: { hijacked: true },
            nested: { change: 'new', removeMe: UNSET_SENTINEL, added: 42 },
            regex_scripts: [{ id: 'r2', scriptName: 'NewRegex', findRegex: 'x', replaceString: 'y' }],
          },
        },
        __proto__: { evil: true },
      },
    })
    assert.equal(mergeRes.status, 200)
    const mergeBody = mergeRes.res.getJson()
    assert.equal(mergeBody.ok, true)
    assert.equal(mergeBody.snapshotSynced, true)
    assert.equal(mergeBody.storageRevision, revBefore + 1)
    assert.ok(lockEvents.includes('enter:card-alice'))
    assert.equal(lockEvents.filter((event) => event === 'enter:card-alice').length, 1, 'merge-attributes must not reenter the card lock')

    const updatedRaw = cards.get('cards/alice.json').raw
    assert.equal(updatedRaw.data.description, 'Updated desc')
    assert.deepEqual(updatedRaw.data.alternate_greetings, ['Only One'])
    assert.equal(updatedRaw.data.creator, 'Original creator')
    assert.equal(updatedRaw.data.character_version, '1.0')
    assert.deepEqual(updatedRaw.data.extensions.regex_scripts, [{ id: 'r2', scriptName: 'NewRegex', findRegex: 'x', replaceString: 'y' }])
    assert.deepEqual(updatedRaw.data.extensions.nested, { keep: 1, change: 'new', added: 42 })
    assert.deepEqual(updatedRaw.data.extensions.dsh_tavern, { assetBindings: { boundPackIds: ['pack-1'] }, protected: true })

    // Verify session snapshot & digest & _storageRevision synced
    const chatAfter = chats.get('session-1')
    assert.equal(chatAfter._storageRevision, revBefore + 1)
    assert.equal(chatAfter.cardDefinitionSnapshot.description, 'Updated desc')
    assert.equal(chatAfter.cardContentDigest, cardContentDigest(chatAfter.cardDefinitionSnapshot))

    // 4. Diverged snapshot must NOT be overwritten
    chatAfter.cardContentDigest = 'diverged-digest-from-old-save'
    const divergedRes = await dispatchHttp(gateway, {
      url: '/api/characters/merge-attributes',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: { avatar: 'Alice.png', data: { personality: 'Brave' } },
    })
    assert.equal(divergedRes.status, 200)
    assert.equal(divergedRes.res.getJson().snapshotSynced, false)
    assert.equal(divergedRes.res.getJson().snapshotDiverged, true)
    assert.equal(chatAfter.cardDefinitionSnapshot.personality, 'Kind')

    // 5. /api/characters/edit-attribute
    const attrRes = await dispatchHttp(gateway, {
      url: '/api/characters/edit-attribute',
      body: { avatar: 'Alice.png', field: 'scenario', value: 'Secret Garden' },
    })
    assert.equal(attrRes.status, 200)
    assert.equal(cards.get('cards/alice.json').raw.data.scenario, 'Secret Garden')

    // 6. /api/characters/edit
    const editRes = await dispatchHttp(gateway, {
      url: '/api/characters/edit',
      body: { avatar_url: 'Alice.png', json_data: JSON.stringify({ data: { first_mes: 'Edited greeting!' } }) },
    })
    assert.equal(editRes.status, 200)
    assert.equal(cards.get('cards/alice.json').raw.data.first_mes, 'Edited greeting!')

    // 7. /api/characters/edit-avatar
    const avatarRes = await dispatchHttp(gateway, {
      url: '/api/characters/edit-avatar',
      body: { avatar_url: 'Alice.png', image: TINY_PNG.toString('base64') },
    })
    assert.equal(avatarRes.status, 200)

    // 8. /api/characters/duplicate
    const dupRes = await dispatchHttp(gateway, { url: '/api/characters/duplicate', body: { avatar_url: 'Alice.png' } })
    assert.equal(dupRes.status, 200)
    assert.match(dupRes.res.getJson().path, /\.png$/)

    // 9. /api/characters/export (json + png)
    const expJson = await dispatchHttp(gateway, { url: '/api/characters/export', body: { avatar_url: 'Alice.png', format: 'json' } })
    assert.equal(expJson.status, 200)
    assert.equal(expJson.res.getJson().name, 'Alice')
    const expPng = await dispatchHttp(gateway, { url: '/api/characters/export', body: { avatar_url: 'Alice.png', format: 'png' } })
    assert.equal(expPng.status, 200)
    assert.equal(expPng.headers['content-type'], 'image/png')

    // 10. /api/characters/chats
    const chatsRes = await dispatchHttp(gateway, { url: '/api/characters/chats', body: { avatar_url: 'Alice.png' } })
    assert.equal(chatsRes.status, 200)
    assert.equal(chatsRes.res.getJson().length, 1)

    // 11. /api/characters/create
    const createRes = await dispatchHttp(gateway, { url: '/api/characters/create', body: { ch_name: 'Bob', description: 'Builder' } })
    assert.equal(createRes.status, 200)
    assert.equal(createRes.res.getText(), 'Bob.png')

    // 12. /api/characters/rename
    const renameRes = await dispatchHttp(gateway, { url: '/api/characters/rename', body: { avatar_url: 'Bob.png', new_name: 'Robert' } })
    assert.equal(renameRes.status, 200)
    assert.equal(renameRes.res.getJson().avatar, 'Robert.png')

    // 13. /api/characters/import & delete
    const impRes = await dispatchHttp(gateway, { url: '/api/characters/import', body: { name: 'Charlie.json', card: { spec: 'chara_card_v3', data: { name: 'Charlie' } } } })
    assert.equal(impRes.status, 200)
    assert.equal(impRes.res.getJson().file_name, 'Charlie.png')

    const delRes = await dispatchHttp(gateway, { url: '/api/characters/delete', body: { avatar_url: 'Charlie.png' } })
    assert.equal(delRes.status, 200)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('worldinfo: legacy book hooks persist changes without writing a second chat snapshot', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-wi-'))
  try {
    const { gateway, chats } = createFixtureHost(dir)
    const revBefore = chats.get('session-1')._storageRevision

    const listRes = await dispatchHttp(gateway, { url: '/api/worldinfo/list', body: {} })
    assert.equal(listRes.status, 200)
    assert.ok(listRes.res.getJson().includes('AliceWorld'))

    const editRes = await dispatchHttp(gateway, {
      url: '/api/worldinfo/edit',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: {
        name: 'AliceWorld',
        data: { entries: { 0: { uid: 0, key: ['magic'], content: 'Updated lore!', comment: 'Magic', disable: false } } },
      },
    })
    assert.equal(editRes.status, 200)
    assert.equal(editRes.res.getJson().persisted, true)
    assert.equal(editRes.res.getJson().snapshotSynced, false)
    assert.equal(chats.get('session-1')._storageRevision, revBefore)
    assert.equal(chats.get('session-1').cardDefinitionSnapshot.character_book.entries[0].content, 'Old lore')

    const getRes = await dispatchHttp(gateway, { url: '/api/worldinfo/get', body: { name: 'AliceWorld' } })
    assert.equal(getRes.status, 200)
    assert.equal(getRes.res.getJson().entries[0].content, 'Updated lore!')

    const impRes = await dispatchHttp(gateway, {
      url: '/api/worldinfo/import',
      body: { name: 'StandaloneBook', data: { entries: { 0: { uid: 0, key: ['k'], content: 'standalone' } } } },
    })
    assert.equal(impRes.status, 200)
    assert.equal(impRes.res.getJson().name, 'StandaloneBook')

    const expRes = await dispatchHttp(gateway, { url: '/api/worldinfo/export', body: { name: 'StandaloneBook' } })
    assert.equal(expRes.status, 200)
    assert.equal(expRes.res.getJson().entries[0].content, 'standalone')

    const delRes = await dispatchHttp(gateway, { url: '/api/worldinfo/delete', body: { name: 'StandaloneBook' } })
    assert.equal(delRes.status, 200)
    const missingRes = await dispatchHttp(gateway, { url: '/api/worldinfo/get', body: { name: 'StandaloneBook' } })
    assert.equal(missingRes.status, 404)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('compat chat mutations never target a host conversation with the same id', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-mutations-'))
  try {
    const host = new Map([['chat-1', 'Original']])
    const gateway = createStCompatGateway({
      dataRoot: dir,
      deleteChat: async id => host.delete(id),
      renameConversation: async (id, title) => host.set(id, title),
    })
    const avatar_url = 'Alice.png'
    const chatfile = 'chat-1.jsonl'
    const post = (url, body) => dispatchHttp(gateway, { url, body })
    const save = await post('/api/chats/save', { avatar_url, file_name: chatfile, chat: [{ mes: 'Copy' }] })
    assert.equal(save.status, 200)
    assert.equal((await post('/api/chats/delete', { avatar_url, chatfile })).status, 200)
    assert.equal(host.get('chat-1'), 'Original')

    const repeated = await post('/api/chats/delete', { avatar_url, chatfile })
    assert.equal(host.get('chat-1'), 'Original')
    assert.equal(repeated.status, 404)
    const rename = await post('/api/chats/rename', { avatar_url, original_file: chatfile, renamed_file: 'Other' })
    assert.equal(host.get('chat-1'), 'Original')
    assert.equal(rename.status, 404)
    assert.equal((await post('/api/chats/delete', { chatfile })).status, 400)
    assert.equal((await post('/api/chats/delete', { avatar_url, chatfile: '.jsonl' })).status, 400)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('character deletion requires a target even with an active session', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-card-delete-'))
  try {
    const { gateway, cards } = createFixtureHost(dir)
    const headers = { 'X-DSH-Tavern-Session-Id': 'session-1' }
    const remove = body => dispatchHttp(gateway, { url: '/api/characters/delete', headers, body })
    assert.equal((await remove({ avatar_url: 'Unknown.png' })).status, 404)
    const missing = await remove({})
    assert.ok(cards.has('cards/alice.json'))
    assert.equal(missing.status, 400)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('chats & groups: single-character JSONL conversion, CRUD, search, recent, and group stubs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-chats-'))
  try {
    const { gateway } = createFixtureHost(dir)

    // Read active DSH session as ST JSONL
    const sessionChat = await dispatchHttp(gateway, {
      url: '/api/chats/get',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: { ch_name: 'Alice', file_name: 'current' },
    })
    assert.equal(sessionChat.status, 200)
    const rows = sessionChat.res.getJson()
    assert.equal(rows[0].character_name, 'Alice')
    assert.equal(rows[1].mes, 'Welcome to the library!')
    assert.equal(rows[2].is_user, true)

    // Save, search, export, rename, delete compat chat
    await dispatchHttp(gateway, {
      url: '/api/chats/save',
      body: {
        avatar_url: 'Alice.png',
        file_name: 'save-1',
        chat: [
          { user_name: 'Hero', character_name: 'Alice' },
          { name: 'Alice', is_user: false, mes: 'Crystal dragon sighting' },
        ],
      },
    })
    const searchRes = await dispatchHttp(gateway, { url: '/api/chats/search', body: { query: 'crystal dragon' } })
    assert.equal(searchRes.status, 200)
    assert.equal(searchRes.res.getJson().length, 1)

    const expTxt = await dispatchHttp(gateway, { url: '/api/chats/export', body: { avatar_url: 'Alice.png', file: 'save-1', format: 'txt' } })
    assert.equal(expTxt.status, 200)
    assert.match(expTxt.res.getText(), /Alice: Crystal dragon sighting/)

    const recentRes = await dispatchHttp(gateway, { url: '/api/chats/recent', body: { max: 10 } })
    assert.equal(recentRes.status, 200)
    assert.ok(recentRes.res.getJson().length >= 2)

    const renameRes = await dispatchHttp(gateway, { url: '/api/chats/rename', body: { avatar_url: 'Alice.png', original_file: 'save-1', renamed_file: 'save-2' } })
    assert.equal(renameRes.status, 200)
    const delRes = await dispatchHttp(gateway, { url: '/api/chats/delete', body: { avatar_url: 'Alice.png', chatfile: 'save-2' } })
    assert.equal(delRes.status, 200)

    // Groups & group chats
    const createdGroup = await dispatchHttp(gateway, { url: '/api/groups/create', body: { name: 'Party', members: ['Alice.png'] } })
    assert.equal(createdGroup.status, 200)
    const groupId = createdGroup.res.getJson().id
    assert.equal((await dispatchHttp(gateway, { url: '/api/groups/all', body: {} })).res.getJson().length, 1)

    await dispatchHttp(gateway, { url: '/api/chats/group/save', body: { id: groupId, chat: [{ name: 'Alice', mes: 'Hi party' }] } })
    const gGet = await dispatchHttp(gateway, { url: '/api/chats/group/get', body: { id: groupId } })
    assert.equal(gGet.res.getJson()[0].mes, 'Hi party')
    const gInfo = await dispatchHttp(gateway, { url: '/api/chats/group/info', body: { id: groupId } })
    assert.equal(gInfo.res.getJson().message_count, 1)
    await dispatchHttp(gateway, { url: '/api/groups/delete', body: { id: groupId } })
    assert.equal((await dispatchHttp(gateway, { url: '/api/groups/all', body: {} })).res.getJson().length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('compat chat rename preserves both chats when the destination already exists', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-chat-rename-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { gateway } = createFixtureHost(dir)
  const post = (action, body) => dispatchHttp(gateway, {
    url: '/api/chats/' + action, headers: { 'x-dsh-tavern-session-id': 'session-1' }, body,
  })
  const avatar_url = 'Alice.png'
  const save = (file_name, mes) => post('save', {
    avatar_url, file_name, chat: [{ user_name: 'Hero', character_name: 'Alice' }, { name: 'Alice', mes }],
  })
  const read = file_name => post('get', { avatar_url, file_name })
  const renameChat = (original_file, renamed_file) => post('rename', { avatar_url, original_file, renamed_file })
  const activeBefore = (await read('current')).res.getJson()
  assert.equal((await save('A', 'source message')).status, 200)
  assert.equal((await save('B', 'destination message')).status, 200)

  assert.equal((await renameChat('A', 'B')).status, 409)
  assert.equal((await read('A')).res.getJson()[1].mes, 'source message')
  assert.equal((await read('B')).res.getJson()[1].mes, 'destination message')
  assert.equal((await renameChat('A', 'C')).status, 200)
  assert.equal((await read('C')).res.getJson()[1].mes, 'source message')
  assert.equal((await renameChat('A', 'D')).status, 404)
  assert.deepEqual((await read('current')).res.getJson(), activeBefore)
})

for (const isGroup of [false, true]) {
  for (const [scenario, separateGateways, targets] of [
    ['same gateway and spelling', false, ['Target', 'Target']],
    ['same gateway and different casing', false, ['Target', 'target']],
    ['separate gateways and same spelling', true, ['Target', 'Target']],
    ['separate gateways and different casing', true, ['Target', 'target']],
  ]) {
    test(`compat ${isGroup ? 'group' : 'single'} chat concurrent rename with ${scenario}`, async t => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-chat-rename-race-'))
      t.after(() => rm(dir, { recursive: true, force: true }))
      const first = createStCompatGateway({ dataRoot: dir })
      const second = separateGateways ? createStCompatGateway({ dataRoot: dir }) : first
      const area = isGroup ? 'groupChats' : 'chats'
      const folder = isGroup ? '' : 'Alice'
      const storage = createStCompatStorage({ dataRoot: dir })
      const list = () => storage.listFiles(area, folder)
      const read = name => storage.readBinary(area, path.join(folder, `${name}.jsonl`))
      const sources = ['First', 'Second']
      for (const name of sources) {
        const saved = await dispatchHttp(first, {
          url: isGroup ? '/api/chats/group/save' : '/api/chats/save',
          body: { avatar_url: 'Alice.png', file_name: name, id: name, chat: [{ name: 'Alice', mes: name }] },
        })
        assert.equal(saved.status, 200)
      }
      const before = await Promise.all(sources.map(read))
      const caseInsensitive = (await read('first')) !== null
      const sameTarget = targets[0] === targets[1] || caseInsensitive
      const results = await Promise.all([first, second].map((gateway, i) => dispatchHttp(gateway, {
        url: '/api/chats/rename',
        body: { is_group: isGroup, avatar_url: 'Alice.png', original_file: sources[i], renamed_file: targets[i] },
      })))
      const statuses = results.map(result => result.status).sort()
      const filenames = await list()
      const after = await Promise.all(filenames.map(file => read(file.replace(/\.jsonl$/, ''))))
      assert.deepEqual(after.sort(Buffer.compare), [...before].sort(Buffer.compare), `Both chats must survive responses ${statuses}`)
      assert.deepEqual(statuses, sameTarget ? [200, 409] : [200, 200])
      for (const [i, result] of results.entries()) {
        if (result.status === 200) {
          assert.equal(result.res.getJson().sanitizedFileName, `${targets[i]}.jsonl`)
          assert.deepEqual(await read(targets[i]), before[i])
          assert.equal(await read(sources[i]), null)
        } else {
          assert.deepEqual(await read(sources[i]), before[i])
        }
      }
      const winner = results.findIndex(result => result.status === 200)
      const upperCase = targets[winner].toUpperCase()
      const changedCase = await dispatchHttp(second, {
        url: '/api/chats/rename',
        body: { is_group: isGroup, avatar_url: 'Alice.png', original_file: targets[winner], renamed_file: upperCase },
      })
      assert.equal(changedCase.status, 200)
      assert.deepEqual(await read(upperCase), before[winner])
      const renamedFiles = filenames.map(file => file === `${targets[winner]}.jsonl` ? `${upperCase}.jsonl` : file)
      assert.deepEqual(await list(), renamedFiles.sort())
    })
  }
}

test('media, files, images, metadata, backgrounds, avatars, sprites, assets, thumbnail & static mounts', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-media-'))
  try {
    const { gateway } = createFixtureHost(dir)

    // Images upload -> folders -> list -> static GET -> delete
    const imgUp = await dispatchHttp(gateway, {
      url: '/api/images/upload',
      body: { image: TINY_PNG.toString('base64'), format: 'png', ch_name: 'Alice', filename: 'portrait' },
    })
    assert.equal(imgUp.status, 200)
    const imgPath = imgUp.res.getJson().path
    assert.equal(imgPath, '/user/images/Alice/portrait.png')

    assert.deepEqual((await dispatchHttp(gateway, { url: '/api/images/folders', body: {} })).res.getJson(), ['Alice'])
    assert.equal((await dispatchHttp(gateway, { url: '/api/images/list/Alice', body: {} })).res.getJson().length, 1)

    const staticImg = await dispatchHttp(gateway, { method: 'GET', url: imgPath })
    assert.equal(staticImg.status, 200)
    assert.equal(staticImg.headers['content-type'], 'image/png')
    assert.deepEqual(staticImg.res.getBuffer(), TINY_PNG)

    // Image metadata & folders
    const folderRes = await dispatchHttp(gateway, { url: '/api/image-metadata/folders/create', body: { name: 'Favorites' } })
    const fid = folderRes.res.getJson().id
    await dispatchHttp(gateway, { url: '/api/image-metadata/folders/assign', body: { folderId: fid, paths: [imgPath] } })
    assert.equal((await dispatchHttp(gateway, { url: '/api/image-metadata/folders/get', body: {} })).res.getJson()[0].images[0], imgPath)

    // Delete image
    await dispatchHttp(gateway, { url: '/api/images/delete', body: { path: imgPath } })
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: imgPath })).status, 404)

    // Files upload -> verify -> static GET -> delete
    const fileUp = await dispatchHttp(gateway, {
      url: '/api/files/upload',
      body: { name: 'save-index.json', data: Buffer.from('{"ok":true}').toString('base64') },
    })
    assert.equal(fileUp.status, 200)
    assert.equal(fileUp.res.getJson().path, '/user/files/save-index.json')
    assert.equal((await dispatchHttp(gateway, { url: '/api/files/verify', body: { path: '/user/files/save-index.json' } })).res.getJson().exists, true)
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/user/files/save-index.json' })).res.getText(), '{"ok":true}')
    await dispatchHttp(gateway, { url: '/api/files/delete', body: { path: '/user/files/save-index.json' } })
    assert.equal((await dispatchHttp(gateway, { url: '/api/files/verify', body: { path: '/user/files/save-index.json' } })).res.getJson().exists, false)

    // Backgrounds & Avatars & Sprites & Assets & Characters & Thumbnail & Extension manifest
    await dispatchHttp(gateway, { url: '/api/backgrounds/upload', body: { name: 'castle.png', image: TINY_PNG.toString('base64') } })
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/backgrounds/castle.png' })).status, 200)
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/thumbnail?type=bg&file=castle.png' })).status, 200)

    await dispatchHttp(gateway, { url: '/api/avatars/upload', body: { name: 'hero.png', image: TINY_PNG.toString('base64') } })
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/User%20Avatars/hero.png' })).status, 200)

    await dispatchHttp(gateway, { url: '/api/sprites/upload', body: { name: 'Alice', label: 'happy', image: TINY_PNG.toString('base64') } })
    const sprites = (await dispatchHttp(gateway, { method: 'GET', url: '/api/sprites/get?name=Alice' })).res.getJson()
    assert.equal(sprites.length, 1)
    assert.equal(sprites[0].label, 'happy')

    const downloaded = (await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: 'https://example.test/asset.mp3', category: 'bgm', filename: 'theme.mp3' } })).res.getJson()
    assert.equal(downloaded.path, '/st-assets/bgm/theme.mp3')
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/st-assets/bgm/theme.mp3' })).status, 200)
    assert.ok(!ST_COMPAT_MOUNT_PREFIXES.includes('/assets'), 'must not mount /assets and shadow DSH Web Vite assets')
    assert.ok(!ST_COMPAT_MOUNT_PREFIXES.includes('/api/settings'), 'must not mount /api/settings prefix and shadow DSH settings RPC')
    assert.ok(!ST_COMPAT_MOUNT_PREFIXES.includes('/api/speech'), 'must not mount /api/speech prefix and shadow DSH speech RPC')
    assert.ok(ST_COMPAT_MOUNT_EXACT.includes('/api/settings/get'))
    assert.ok(ST_COMPAT_MOUNT_EXACT.includes('/api/settings/save'))

    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/characters/Alice.png' })).status, 200)
    const manifest = await dispatchHttp(gateway, { method: 'GET', url: '/scripts/extensions/third-party/JS-Slash-Runner/manifest.json' })
    assert.equal(manifest.status, 200)
    assert.match(manifest.res.getJson().display_name, /JS-Slash-Runner/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('proxy, chat-completions (custom + SSE + DSH fallback), tokenizers, users, settings, secrets, extensions, aliases & 501', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-proxy-'))
  try {
    const { gateway } = createFixtureHost(dir)

    // Chat completions: custom URL non-streaming
    const ccCustom = await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      body: { custom_url: 'https://api.custom.test/v1', api_key: 'sk-test', model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
    })
    assert.equal(ccCustom.status, 200)
    assert.equal(ccCustom.res.getJson().choices[0].message.content, 'Custom proxy reply')

    // Chat completions: custom URL SSE streaming
    const ccStream = await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      body: { custom_url: 'https://api.custom.test/v1', stream: true, messages: [{ role: 'user', content: 'stream' }] },
    })
    assert.equal(ccStream.status, 200)
    assert.match(ccStream.headers['content-type'], /text\/event-stream/)
    assert.match(ccStream.res.getText(), /Hello /)
    assert.match(ccStream.res.getText(), /\[DONE\]/)

    // Chat completions: DSH current model fallback (non-streaming & SSE)
    const ccFallback = await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      headers: { 'X-DSH-Tavern-Session-Id': 'session-1' },
      body: { messages: [{ role: 'user', content: 'fallback' }] },
    })
    assert.equal(ccFallback.status, 200)
    assert.equal(ccFallback.res.getJson().choices[0].message.content, 'DSH fallback for 1 msgs')

    const ccStatus = await dispatchHttp(gateway, { url: '/api/backends/chat-completions/status', body: {} })
    assert.equal(ccStatus.status, 200)
    assert.equal(ccStatus.res.getJson().data[0].id, 'dsh-deepseek-v3')

    // Generic CORS proxy /proxy/:url(*)
    const proxyRes = await dispatchHttp(gateway, {
      method: 'POST',
      url: '/proxy/https://api.external.test/v1/echo',
      body: { ping: 1 },
    })
    assert.equal(proxyRes.status, 200)
    assert.equal(proxyRes.headers['x-upstream-echo'], 'yes')
    assert.equal(proxyRes.res.getJson().proxiedUrl, 'https://api.external.test/v1/echo')

    // Tokenizers
    const tokEnc = await dispatchHttp(gateway, { url: '/api/tokenizers/llama3/encode', body: { text: '你好 world' } })
    assert.equal(tokEnc.status, 200)
    assert.ok(tokEnc.res.getJson().count >= 3)
    const tokCount = await dispatchHttp(gateway, { url: '/api/tokenizers/openai/count', body: { messages: [{ role: 'user', content: 'hello world' }] } })
    assert.equal(tokCount.status, 200)
    assert.ok(tokCount.res.getJson().count > 0)

    // Users (both GET and POST /api/users/me)
    const meGet = await dispatchHttp(gateway, { method: 'GET', url: '/api/users/me' })
    assert.equal(meGet.status, 200)
    assert.equal(meGet.res.getJson().handle, 'default-user')
    assert.equal(meGet.res.getJson().name, 'local')
    const mePost = await dispatchHttp(gateway, { method: 'POST', url: '/api/users/me', body: {} })
    assert.equal(mePost.status, 200)
    assert.equal(mePost.res.getJson().handle, 'default-user')

    // Settings, Presets, Quick Replies, Themes, Secrets (isolated in st-compat/secrets.json)
    await dispatchHttp(gateway, { url: '/api/settings/save', body: { power_user: { theme: 'Night' } } })
    const gotSettings = (await dispatchHttp(gateway, { url: '/api/settings/get', body: {} })).res.getJson()
    assert.equal(JSON.parse(gotSettings.settings).power_user.theme, 'Night')

    const secSettings = (await dispatchHttp(gateway, { url: '/api/secrets/settings', body: {} })).res.getJson()
    assert.equal(secSettings.allowKeysExposure, false)
    const secWrite = await dispatchHttp(gateway, { url: '/api/secrets/write', body: { key: 'api_key_custom', label: 'MyKey', value: 'sk-secret-123456' } })
    assert.equal(secWrite.status, 200)
    const secRead = (await dispatchHttp(gateway, { url: '/api/secrets/read', body: {} })).res.getJson()
    assert.match(secRead.api_key_custom[0].value, /\*\*\*/)
    const secFind = await dispatchHttp(gateway, { url: '/api/secrets/find', body: { key: 'api_key_custom' } })
    assert.equal(secFind.status, 403)
    const secView = await dispatchHttp(gateway, { url: '/api/secrets/view', body: {} })
    assert.equal(secView.status, 403)

    // Extensions & Core
    const extDiscover = await dispatchHttp(gateway, { method: 'GET', url: '/api/extensions/discover' })
    assert.equal(extDiscover.status, 200)
    assert.ok(extDiscover.res.getJson().some(e => e.name.includes('JS-Slash-Runner')))
    const extInstall = await dispatchHttp(gateway, { url: '/api/extensions/install', body: { url: 'https://github.com/test/ext' } })
    assert.equal(extInstall.status, 501)
    assert.equal(extInstall.res.getJson().ok, false)
    assert.equal(extInstall.res.getJson().unsupported, true)

    // Bundled jQuery compatibility route
    const jqRes = await dispatchHttp(gateway, { method: 'GET', url: '/lib/jquery-3.5.1.min.js' })
    assert.equal(jqRes.status, 200)
    assert.match(String(jqRes.headers['content-type'] || ''), /javascript/i)
    assert.ok(jqRes.res.getText().length > 1000)

    assert.equal((await dispatchHttp(gateway, { url: '/api/ping', body: {} })).status, 204)
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/csrf-token' })).res.getJson().token, 'dsh-tavern')
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/version' })).res.getJson().pkgVersion, '1.19.1')

    // All 50 deprecated aliases -> 308 Permanent Redirect
    assert.equal(Object.keys(DEPRECATED_ROUTE_ALIASES).length, 49) // + 1 dynamic /listimgfiles/:folder = 50 total
    const depMerge = await dispatchHttp(gateway, { url: '/v2/editcharacterattribute', body: {} })
    assert.equal(depMerge.status, 308)
    assert.equal(depMerge.headers.location, '/api/characters/merge-attributes')
    const depListImg = await dispatchHttp(gateway, { url: '/listimgfiles/Alice', body: {} })
    assert.equal(depListImg.status, 308)
    assert.equal(depListImg.headers.location, '/api/images/list/Alice')

    // Proprietary backends return structured 501 JSON instead of bare 404
    for (const route of ['/api/novelai/generate', '/api/horde/status', '/api/sd/comfy/ping', '/api/backends/kobold/generate', '/api/backends/text-completions/generate']) {
      const r = await dispatchHttp(gateway, { url: route, body: {} })
      assert.equal(r.status, 501)
      assert.equal(r.res.getJson().code, 'ST_PROPRIETARY_BACKEND_UNSUPPORTED')
    }

    // DSH native routes are never hijacked
    const dshNative = await dispatchHttp(gateway, { url: '/api/dsh-tavern/listCards', body: {} })
    assert.equal(dshNative.handled, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('routes.js single-point mount and client http-interceptor coexist with script-card-update', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-wire-'))
  try {
    const { gateway } = createFixtureHost(dir)
    const registered = []
    const webServer = {
      register(route) {
        registered.push(route)
        return () => {}
      },
    }
    const ctx = {
      get: name => (name === 'webServer' ? webServer : { requestRejection: () => undefined, trustedHosts: [] }),
      effect: fn => fn(),
    }
    registerTavernHttpRoutes({
      ctx,
      stCompatGateway: gateway,
      dispatch: async () => ({}),
      performanceDiagnostics: { http() {} },
      runtimeGeneration: 1,
      runtimeReadiness: Promise.resolve({ ok: true }),
      str: String,
    })
    assert.ok(registered.some(r => r.path === '/api/characters'))
    assert.ok(registered.some(r => r.path === '/proxy'))
    assert.ok(registered.some(r => r.path === '/user/images'))

    // Test client interceptor + script-card-update layering
    const interceptorSrc = await readFile(new URL('../tavern-plugin/src/client/st-compat/http-interceptor.js', import.meta.url), 'utf8')
    const cardUpdateSrc = await readFile(new URL('../tavern-plugin/src/client/modules/script-card-update.js', import.meta.url), 'utf8')
    const clientApi = vm.runInNewContext(
      `${interceptorSrc}\n${cardUpdateSrc}\n;({ installStCompatHttpInterceptor, installTavernScriptCardUpdate })`,
      { URL, Headers },
    )

    const forwarded = []
    const mutated = []
    const win = {
      location: { href: 'http://127.0.0.1:3080/', origin: 'http://127.0.0.1:3080', protocol: 'http:', host: '127.0.0.1:3080' },
      URL,
      Headers,
      Response,
      Blob,
      atob,
      btoa,
      __dshTavernSelectedSessionId: 'session-42',
      fetch: async (input, init) => {
        const hdrs = new Headers(init?.headers || {})
        forwarded.push({ url: String(input), sessionHeader: hdrs.get('X-DSH-Tavern-Session-Id') })
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      },
    }

    const stopInterceptor = clientApi.installStCompatHttpInterceptor({
      window: win,
      onCardMutated: (sid, route) => mutated.push([sid, route]),
    })
    const stopCardUpdate = clientApi.installTavernScriptCardUpdate({
      window: win,
      rpc: async () => ({ path: 'cards/a.json', card: { data: { name: 'A', extensions: {} } }, worldName: '', world: null }),
      ask: async () => false,
    })

    // 1. /api/characters/merge-attributes flows to ST Virtual Backend with session header & triggers onCardMutated
    await win.fetch('/api/characters/merge-attributes', { method: 'POST', body: JSON.stringify({ avatar: 'A.png', data: {} }) })
    assert.equal(forwarded.at(-1).url, '/api/characters/merge-attributes')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')
    assert.deepEqual(mutated, [['session-42', '/api/characters/merge-attributes']])

    // 2. /api/images/upload flows with session header
    await win.fetch('/api/images/upload', { method: 'POST', body: '{}' })
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    // 3. /api/dsh-tavern/* is untouched (no ST session header injected)
    await win.fetch('/api/dsh-tavern/listCards', { method: 'POST', body: '{}' })
    assert.equal(forwarded.at(-1).sessionHeader, null)

    // 4. /api/characters/edit for current card still hits script-card-update confirmation dialog (returns 409 when declined)
    const form = new FormData()
    form.set('avatar_url', 'A.png')
    form.set('json_data', JSON.stringify({ data: { name: 'A', description: 'changed', extensions: {} } }))
    const editResp = await win.fetch('/api/characters/edit', { method: 'POST', body: form })
    assert.equal(editResp.status, 409)

    // 5. P0 non-shadowing: /api/settings/get, independent /api/worldinfo/*, and non-current /api/characters/get
    // pass through to the ST Virtual Backend with X-DSH-Tavern-Session-Id instead of being swallowed.
    await win.fetch('/api/settings/get', { method: 'POST', body: '{}' })
    assert.equal(forwarded.at(-1).url, '/api/settings/get')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    await win.fetch('/api/worldinfo/edit', { method: 'POST', body: JSON.stringify({ name: 'IndependentBook', data: { entries: {} } }) })
    assert.equal(forwarded.at(-1).url, '/api/worldinfo/edit')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    await win.fetch('/api/worldinfo/get', { method: 'POST', body: JSON.stringify({ name: 'IndependentBook' }) })
    assert.equal(forwarded.at(-1).url, '/api/worldinfo/get')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    await win.fetch('/api/worldinfo/delete', { method: 'POST', body: JSON.stringify({ name: 'IndependentBook' }) })
    assert.equal(forwarded.at(-1).url, '/api/worldinfo/delete')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    await win.fetch('/api/characters/get', { method: 'POST', body: JSON.stringify({ avatar_url: 'Other.png' }) })
    assert.equal(forwarded.at(-1).url, '/api/characters/get')
    assert.equal(forwarded.at(-1).sessionHeader, 'session-42')

    stopCardUpdate()
    stopInterceptor()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P0-4: streaming proxy and chat-completions abort upstream on client disconnect and avoid ERR_HTTP_HEADERS_SENT', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-p0-4-'))
  const dnsLookup = async () => [{ address: '93.184.216.34', family: 4 }]
  try {
    // 1. /proxy/* client disconnect aborts upstream signal and cancels reader
    {
      let capturedSignal = null
      let readerCancelled = false
      let pullCount = 0
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        fetchImpl: async (_url, init) => {
          capturedSignal = init?.signal || null
          const body = new ReadableStream({
            pull(controller) {
              pullCount += 1
              if (pullCount === 1) {
                controller.enqueue(new TextEncoder().encode('chunk-1\n'))
              } else {
                // Keep stream pending until cancelled
                return new Promise(() => {})
              }
            },
            cancel() {
              readerCancelled = true
            },
          })
          return new Response(body, { status: 200, headers: { 'Content-Type': 'text/plain' } })
        },
      })

      const req = Readable.from([])
      req.method = 'GET'
      req.url = '/proxy/https://example.com/stream'
      req.headers = {}
      const res = createMockResponse()
      const origWrite = res.write.bind(res)
      res.write = (chunk, ...args) => {
        const ret = origWrite(chunk, ...args)
        // Simulate client disconnect right after first chunk
        res.destroy()
        return ret
      }

      const handled = await gateway.handleRequest(req, res)
      assert.equal(handled, true)
      assert.ok(capturedSignal, 'fetchImpl should receive AbortSignal')
      assert.equal(capturedSignal.aborted, true, 'upstream signal should be aborted on client close')
      assert.equal(readerCancelled, true, 'upstream reader should be cancelled on disconnect')
      assert.equal(res.listenerCount('close'), 0, 'close listener should be cleaned up')
    }

    // 1b. /proxy/* client close event during pending upstream fetch aborts signal via res.on('close')
    {
      let aborted = false
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          })
        }),
      })
      const req = Readable.from([])
      req.method = 'GET'
      req.url = '/proxy/https://example.com/slow-stream'
      req.headers = {}
      const res = createMockResponse()
      const handlePromise = gateway.handleRequest(req, res)
      await new Promise(resolve => setImmediate(resolve))
      res.emit('close')
      const handled = await handlePromise
      assert.equal(handled, true)
      assert.equal(aborted, true, 'res close event should abort in-flight upstream fetch')
      assert.equal(res.listenerCount('close'), 0)
    }

    // 2. /proxy/* mid-stream error after headersSent does not throw ERR_HTTP_HEADERS_SENT
    {
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        fetchImpl: async () => {
          let step = 0
          const body = new ReadableStream({
            pull(controller) {
              step += 1
              if (step === 1) {
                controller.enqueue(new TextEncoder().encode('first'))
              } else {
                controller.error(new Error('upstream reset'))
              }
            },
          })
          return new Response(body, { status: 200, headers: { 'Content-Type': 'text/plain' } })
        },
      })
      const r = await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://example.com/err' })
      assert.equal(r.handled, true)
      assert.equal(r.status, 200)
      assert.equal(r.res.writableEnded, true)
      assert.equal(r.res.getText(), 'first')
    }

    // 3. /api/backends/chat-completions/generate streaming abort on disconnect + mid-stream error safety
    {
      let capturedSignal = null
      let readerCancelled = false
      let pullCount = 0
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        fetchImpl: async (_url, init) => {
          capturedSignal = init?.signal || null
          const body = new ReadableStream({
            pull(controller) {
              pullCount += 1
              if (pullCount === 1) {
                controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'))
              } else {
                return new Promise(() => {})
              }
            },
            cancel() {
              readerCancelled = true
            },
          })
          return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
        },
      })

      const payload = Buffer.from(JSON.stringify({
        custom_url: 'https://llm.example.com/v1',
        stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }))
      const req = Readable.from([payload])
      req.method = 'POST'
      req.url = '/api/backends/chat-completions/generate'
      req.headers = { 'content-type': 'application/json' }
      const res = createMockResponse()
      const origWrite = res.write.bind(res)
      res.write = (chunk, ...args) => {
        const ret = origWrite(chunk, ...args)
        res.destroy()
        return ret
      }

      const handled = await gateway.handleRequest(req, res)
      assert.equal(handled, true)
      assert.ok(capturedSignal)
      assert.equal(capturedSignal.aborted, true)
      assert.equal(readerCancelled, true)
      assert.equal(res.listenerCount('close'), 0)
    }

    {
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        fetchImpl: async () => {
          let step = 0
          const body = new ReadableStream({
            pull(controller) {
              step += 1
              if (step === 1) {
                controller.enqueue(new TextEncoder().encode('data: {"ok":true}\n\n'))
              } else {
                controller.error(new Error('sse mid-stream boom'))
              }
            },
          })
          return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
        },
      })
      const r = await dispatchHttp(gateway, {
        url: '/api/backends/chat-completions/generate',
        body: { custom_url: 'https://llm.example.com/v1', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      })
      assert.equal(r.handled, true)
      assert.equal(r.status, 200)
      assert.equal(r.res.writableEnded, true)
      assert.match(r.res.getText(), /"ok":true/)
    }

    // 4. http-gateway top-level catch avoids ERR_HTTP_HEADERS_SENT if error occurs after headers are sent
    {
      const gateway = createStCompatGateway({
        dataRoot: dir,
      })
      const req = Readable.from([])
      req.method = 'GET'
      req.url = '/version'
      req.headers = {}
      const res = createMockResponse()
      res.end = () => {
        if (!res._threwOnce) {
          res._threwOnce = true
          throw new Error('simulated post-header write failure')
        }
        Writable.prototype.end.call(res)
      }
      const handled = await gateway.handleRequest(req, res)
      assert.equal(handled, true)
      assert.equal(res.statusCode, 200)
      assert.equal(res.writableEnded, true)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1-5: asset download timeout/size limit, dataMaidTokens TTL/cap eviction, and binary file locks', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-p1-5-'))
  const dnsLookup = async () => [{ address: '93.184.216.34', family: 4 }]
  try {
    // 1. /api/assets/download timeout -> 504
    {
      let signalAborted = false
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        assetDownloadTimeoutMs: 40,
        fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            signalAborted = true
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          })
        }),
      })
      const r = await dispatchHttp(gateway, {
        url: '/api/assets/download',
        body: { url: 'https://example.com/slow.bin', category: 'misc', filename: 'slow.bin' },
      })
      assert.equal(r.status, 504)
      assert.equal(signalAborted, true)
    }

    // 2. /api/assets/download streaming byte cap -> 413 and aborts stream
    {
      let chunksPulled = 0
      let cancelled = false
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        assetDownloadMaxBytes: 16,
        fetchImpl: async () => {
          const body = new ReadableStream({
            pull(controller) {
              chunksPulled += 1
              if (chunksPulled <= 5) {
                controller.enqueue(new Uint8Array(10))
              } else {
                controller.close()
              }
            },
            cancel() {
              cancelled = true
            },
          })
          return new Response(body, { status: 200 })
        },
      })
      const r = await dispatchHttp(gateway, {
        url: '/api/assets/download',
        body: { url: 'https://example.com/big.bin', category: 'misc', filename: 'big.bin' },
      })
      assert.equal(r.status, 413)
      assert.equal(cancelled, true)
      assert.ok(chunksPulled <= 3, `expected early abort, got ${chunksPulled} chunks pulled`)
      assert.equal(await gateway.storage.exists('assets', 'misc/big.bin'), false)
    }

    // 3. /api/assets/download Content-Length header exceeding cap -> immediate 413
    {
      const gateway = createStCompatGateway({
        dataRoot: dir,
        dnsLookup,
        assetDownloadMaxBytes: 16,
        fetchImpl: async () => new Response(new Uint8Array(4), {
          status: 200,
          headers: { 'Content-Length': '999999' },
        }),
      })
      const r = await dispatchHttp(gateway, {
        url: '/api/assets/download',
        body: { url: 'https://example.com/header-big.bin', category: 'misc', filename: 'header-big.bin' },
      })
      assert.equal(r.status, 413)
    }

    // 4. dataMaidTokens max entries cap (100 default) & TTL eviction
    {
      const gateway = createStCompatGateway({ dataRoot: dir })
      const tokens = []
      for (let i = 0; i < 105; i++) {
        const rep = await dispatchHttp(gateway, { url: '/api/data-maid/report', body: {} })
        assert.equal(rep.status, 200)
        tokens.push(rep.res.getJson().token)
      }
      // Oldest tokens (0..4) evicted -> Invalid token
      const evictedView = await dispatchHttp(gateway, { method: 'GET', url: `/api/data-maid/view?token=${tokens[0]}` })
      assert.equal(evictedView.res.getJson().error, 'Invalid token')
      // Newest token still valid -> reaches File not found
      const validView = await dispatchHttp(gateway, { method: 'GET', url: `/api/data-maid/view?token=${tokens.at(-1)}` })
      assert.equal(validView.res.getJson().error, 'File not found')
    }

    {
      const gateway = createStCompatGateway({ dataRoot: dir, dataMaidTokenTtlMs: 25 })
      const rep = await dispatchHttp(gateway, { url: '/api/data-maid/report', body: {} })
      const token = rep.res.getJson().token
      const before = await dispatchHttp(gateway, { method: 'GET', url: `/api/data-maid/view?token=${token}` })
      assert.equal(before.res.getJson().error, 'File not found')
      await new Promise(resolve => setTimeout(resolve, 45))
      const after = await dispatchHttp(gateway, { method: 'GET', url: `/api/data-maid/view?token=${token}` })
      assert.equal(after.res.getJson().error, 'Invalid token')
    }

    // 5. storage.deleteBinary & renameBinary serialize cleanly with writeBinary via withFileLock
    {
      const storage = createStCompatStorage({ dataRoot: dir })
      const p1 = storage.writeBinary('userFiles', 'race.bin', Buffer.from('v1'))
      const p2 = storage.renameBinary('userFiles', 'race.bin', 'race-moved.bin')
      const p3 = storage.deleteBinary('userFiles', 'race-moved.bin')
      const p4 = storage.writeBinary('userFiles', 'race-moved.bin', Buffer.from('v2'))
      await Promise.all([p1, p2, p3, p4])
      const finalBuf = await storage.readBinary('userFiles', 'race-moved.bin')
      assert.equal(finalBuf.toString('utf8'), 'v2')
      assert.equal(await storage.exists('userFiles', 'race.bin'), false)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Workstream 2: multipart PNG import (ccv3/zTXt), omitted-arg chat export, JSON-array chat import & real DSH chat schema', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-ws2-'))
  try {
    const { deflateSync, crc32: zlibCrc32 } = await import('node:zlib')
    const { cardImport, pngCardTextChunk, pngWithTextChunks } = await import('../tavern-plugin/lib/domain/card-assets.js')
    const { createCardPreparation } = await import('../tavern-plugin/lib/domain/card-preparation.js')
    const { dshChatToStJsonl } = await import('../tavern-plugin/lib/st-compat/chats-handler.js')

    const prep = createCardPreparation({ id: () => 'c1', now: Date.now })
    const importedDocs = []
    const ts1 = Date.UTC(2026, 10, 9, 6, 0, 0)
    const realChat = {
      id: 'real-chat',
      sessionId: 'sess-real',
      cardName: '星野',
      createdAt: ts1,
      macroState: { userName: '小张' },
      tavernPluginMetadata: { foo: 'bar' },
      messages: [
        { role: 'assistant', ts: ts1, sourceText: '真实开场', swipeId: 1, swipes: ['草稿', '真实开场'], variables: [{ stat_data: { hp: 1 } }, { stat_data: { hp: 9 } }] },
        { role: 'assistant', placeholder: true, text: '跳过占位' },
        { role: 'user', ts: ts1 + 1000, text: '用户正文' },
      ],
    }

    const gateway = createStCompatGateway({
      dataRoot: dir,
      importCard: async payload => {
        const processed = cardImport(payload)
        const doc = prep.create({ kind: 'import', payload: processed.payload })
        importedDocs.push(doc)
        return { card: { path: 'cards/test.json', name: doc.raw.data.name } }
      },
      chatForSession: async sid => (sid === 'sess-real' ? realChat : null),
    })

    // 1. Multipart PNG import with chara(V2) before zTXt ccv3(V3) -> real cardImport + cardPreparation uses ccv3
    const v2 = JSON.stringify({ spec: 'chara_card_v2', data: { name: 'V2Wrong' } })
    const v3B64 = Buffer.from(JSON.stringify({ spec: 'chara_card_v3', data: { name: 'V3Winner', character_version: '2.0' } }), 'utf8').toString('base64')
    const ztxtBody = Buffer.concat([Buffer.from('ccv3\0', 'latin1'), Buffer.from([0]), deflateSync(Buffer.from(v3B64, 'latin1'))])
    const ztxtPayload = Buffer.concat([Buffer.from('zTXt', 'ascii'), ztxtBody])
    const ztxtChunk = Buffer.alloc(ztxtPayload.length + 8)
    ztxtChunk.writeUInt32BE(ztxtBody.length, 0)
    ztxtPayload.copy(ztxtChunk, 4)
    ztxtChunk.writeUInt32BE(zlibCrc32(ztxtPayload), ztxtPayload.length + 4)
    const dualPng = pngWithTextChunks(TINY_PNG, [pngCardTextChunk('chara', v2), ztxtChunk])

    const boundary = '----dsh-ws2-boundary'
    const multipartBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="avatar"; filename="card.png"\r\nContent-Type: image/png\r\n\r\n`, 'utf8'),
      dualPng,
      Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    ])
    const impPngRes = await dispatchHttp(gateway, {
      url: '/api/characters/import',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody,
    })
    assert.equal(impPngRes.status, 200)
    assert.equal(impPngRes.res.getJson().file_name, 'V3Winner.png')
    assert.equal(importedDocs[0].raw.data.character_version, '2.0')

    // 2. /api/chats/export with omitted file/avatar falls back cleanly to active session & uses real DSH fields
    const directRows = dshChatToStJsonl(realChat)
    assert.equal(directRows[0].user_name, '小张')
    assert.equal(directRows[0].chat_metadata.foo, 'bar')
    assert.equal(directRows.length, 3)
    assert.equal(directRows[1].send_date, new Date(ts1).toISOString())
    assert.equal(directRows[1].swipe_id, 1)
    assert.equal(directRows[1].variables[1].stat_data.hp, 9)

    const expActive = await dispatchHttp(gateway, {
      url: '/api/chats/export',
      headers: { 'X-DSH-Tavern-Session-Id': 'sess-real' },
      body: { format: 'jsonl' },
    })
    assert.equal(expActive.status, 200)
    const exportedLines = expActive.res.getJson().result.trim().split('\n').map(JSON.parse)
    assert.equal(exportedLines[0].user_name, '小张')
    assert.equal(exportedLines[1].mes, '真实开场')

    // 3. /api/chats/import multipart single-line JSON array unwraps properly (no [[...]])
    const jsonArrayBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="avatar_url"\r\n\r\n星野.png\r\n--${boundary}\r\nContent-Disposition: form-data; name="avatar"; filename="arr.json"\r\nContent-Type: application/json\r\n\r\n`, 'utf8'),
      Buffer.from(JSON.stringify([{ user_name: '小张', character_name: '星野' }, { name: '星野', is_user: false, mes: '数组导入' }]), 'utf8'),
      Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    ])
    const impChatRes = await dispatchHttp(gateway, {
      url: '/api/chats/import',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: jsonArrayBody,
    })
    assert.equal(impChatRes.status, 200)
    const gotArr = await dispatchHttp(gateway, {
      url: '/api/chats/get',
      body: { avatar_url: '星野.png', file_name: impChatRes.res.getJson().result },
    })
    assert.equal(gotArr.status, 200)
    assert.equal(gotArr.res.getJson().length, 2)
    assert.equal(gotArr.res.getJson()[1].mes, '数组导入')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('st-compat delete/rename/download endpoints reject empty or dot-only filenames with 400 without touching default files', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-safe-filename-'))
  try {
    const { gateway } = createFixtureHost(dir)
    const s = gateway.storage

    // Seed sentinel files that previously would have been deleted by sanitizeFilename fallback ('file' / 'default' / 'chat' / 'worldinfo')
    await s.writeBinary('backgrounds', 'file', Buffer.from('bg-sentinel'))
    await s.writeBinary('avatars', 'file', Buffer.from('avatar-sentinel'))
    await s.writeBinary('sprites', 'file/file.png', Buffer.from('sprite-sentinel'))
    await s.writeBinary('assets', 'file/file', Buffer.from('asset-sentinel'))
    await s.writeBinary('presets', 'openai/default.json', Buffer.from('{}'))
    await s.writeBinary('quickReplies', 'default.json', Buffer.from('{}'))
    await s.writeBinary('themes', 'default.json', Buffer.from('{}'))
    await s.writeBinary('backups', 'file', Buffer.from('backup-sentinel'))
    await s.writeBinary('settingsSnapshots', 'file', Buffer.from('{}'))
    await s.writeBinary('groupChats', 'chat.jsonl', Buffer.from('{"mes":"keep"}\n'))
    await s.writeBinary('worldinfo', 'worldinfo.json', Buffer.from('{"entries":{}}'))

    const badRequests = [
      ['/api/backgrounds/delete', {}],
      ['/api/backgrounds/delete', { bg: '...' }],
      ['/api/backgrounds/rename', { old_bg: '', new_bg: 'next.png' }],
      ['/api/backgrounds/rename', { old_bg: 'file', new_bg: '..' }],
      ['/api/avatars/delete', {}],
      ['/api/avatars/delete', { avatar: '...' }],
      ['/api/sprites/delete', { name: '', label: 'happy' }],
      ['/api/sprites/delete', { name: 'file', label: '..' }],
      ['/api/assets/delete', { category: '', filename: 'a.mp3' }],
      ['/api/assets/delete', { category: 'bgm', filename: '...' }],
      ['/api/presets/delete', { apiId: 'openai' }],
      ['/api/presets/delete', { apiId: 'openai', name: '...' }],
      ['/api/quick-replies/delete', {}],
      ['/api/quick-replies/delete', { name: '..' }],
      ['/api/themes/delete', {}],
      ['/api/themes/delete', { name: '...' }],
      ['/api/backups/chat/delete', {}],
      ['/api/backups/chat/delete', { name: '..' }],
      ['/api/backups/chat/download', {}],
      ['/api/settings/load-snapshot', {}],
      ['/api/settings/restore-snapshot', { name: '...' }],
      ['/api/chats/rename', { is_group: true, original_file: '...', renamed_file: 'next.jsonl' }],
      ['/api/chats/rename', { is_group: true, original_file: 'chat.jsonl', renamed_file: '...' }],
      ['/api/chats/group/delete', {}],
      ['/api/chats/group/delete', { id: '...' }],
      ['/api/worldinfo/delete', { name: '' }],
      ['/api/worldinfo/delete', { name: '...' }],
    ]

    for (const [url, body] of badRequests) {
      const resp = await dispatchHttp(gateway, { url, body })
      assert.equal(resp.status, 400, `${url} with ${JSON.stringify(body)} should return 400`)
      assert.equal(resp.res.getJson().code, 'INVALID_FILENAME', `${url} should report INVALID_FILENAME`)
    }

    // Verify every sentinel file survived untouched
    assert.equal(await s.exists('backgrounds', 'file'), true)
    assert.equal(await s.exists('avatars', 'file'), true)
    assert.equal(await s.exists('sprites', 'file/file.png'), true)
    assert.equal(await s.exists('assets', 'file/file'), true)
    assert.equal(await s.exists('presets', 'openai/default.json'), true)
    assert.equal(await s.exists('quickReplies', 'default.json'), true)
    assert.equal(await s.exists('themes', 'default.json'), true)
    assert.equal(await s.exists('backups', 'file'), true)
    assert.equal(await s.exists('groupChats', 'chat.jsonl'), true)
    assert.equal(await s.exists('worldinfo', 'worldinfo.json'), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function persistenceFixture(t, embedded = false, hooks) {
  const h = await createHelperWorldbookHost(embedded, false, hooks)
  t.after(h.cleanup)
  if (embedded) {
    h.chat.cardDefinitionSnapshot = await h.readCard()
    h.chat.cardContentDigest = cardContentDigest(h.chat.cardDefinitionSnapshot)
  }
  const makeGateway = storage => createStCompatGateway({
    dataRoot: h.directory,
    storage,
    tavernScriptHostAdapter: h.makeAdapter(),
    listWorldBooks: async () => ({ ...await h.library.catalog(), sessionCardPath: h.chat.cardPath }),
    chatForSession: async () => h.chat,
    patchChat: async () => { throw new Error('unexpected second snapshot write') },
  })
  function connect(storage) {
    const gateway = makeGateway(storage)
    return async (action, body = {}, status = 200, session = 'audit') => {
      const result = await dispatchHttp(gateway, {
        url: '/api/' + action, body, headers: { 'x-dsh-tavern-session-id': session },
      })
      assert.equal(result.status, status, result.res.getText())
      return result.res.getJson()
    }
  }
  const post = connect(), name = '审计书'
  return { ...h, post, connect, makeGateway, name, get: () => post('worldinfo/get', { name }),
    edit: (data, status) => post('worldinfo/edit', { name, data }, status) }
}

test('rejected world writes preserve the library, pinned save and compatibility copy', async t => {
  const h = await persistenceFixture(t, true)
  const storage = createStCompatStorage({ dataRoot: h.directory })
  const file = 'worldinfo/' + h.name + '.json'
  const prior = { entries: {}, legacy: true }
  await storage.writeJson(file, prior)
  const library = await h.read()
  for (const stale of [false, true]) {
    if (stale) h.chat.cardDefinitionSnapshot.character_book.entries[0].content = 'FORK'
    const before = structuredClone(h.chat)
    const data = await h.get()
    data.entries[7].content = 'EDIT'
    if (!stale) data.entries[7].uid = 8
    const rejected = await h.edit(data, 409)
    assert.match(rejected.error, stale ? /旧版/ : /编号/)
    assert.deepEqual(h.chat, before)
    assert.deepEqual(await h.read(), library)
    assert.deepEqual(await storage.readJson(file), prior)
    assert.equal(h.writes.length, 0)
  }
})

test('embedded edits persist once with native fields, survive reopening and do not export read tokens', async t => {
  const h = await persistenceFixture(t, true)
  const data = await h.get()
  Object.assign(data.entries[7], { content: 'EDIT', position: 4, depth: 3 })
  const saved = await h.edit(data)
  assert.equal(saved.snapshotSynced, true)
  assert.equal(h.writes.length, 1)
  const stored = await h.readChat()
  const entry = stored.cardDefinitionSnapshot.character_book.entries[0]
  assert.deepEqual(entry.extensions, { vendor: 'keep', position: 4, depth: 3 })
  assert.deepEqual(stored.cardDefinitionSnapshot.character_book, await h.read())
  assert.equal(stored.cardContentDigest, cardContentDigest(stored.cardDefinitionSnapshot))
  const exported = await h.connect()('worldinfo/export', { name: h.name })
  assert.equal(exported.entries[7].position, 4)
  assert.equal(exported.entries[7].depth, 3)
  assert.equal(exported._dshReadVersion, undefined)
  assert.equal((await h.read())._dshReadVersion, undefined)
  assert.ok(saved._dshReadVersion && saved._dshReadVersion !== data._dshReadVersion)
  data._dshReadVersion = saved._dshReadVersion
  data.entries[7].content = 'EDIT2'
  await h.edit(data)
  assert.equal(h.writes.length, 2)
  const second = (await h.readChat()).cardDefinitionSnapshot.character_book.entries[0]
  assert.equal(second.content, 'EDIT2')
  assert.equal(second.extensions.depth, 3)
})

test('two HTTP readers merge disjoint edits and reject conflicting, missing and expired versions', async t => {
  const h = await persistenceFixture(t)
  const a = await h.get(), b = await h.get(), c = await h.get()
  a.entries[7].content = 'window-A'
  b.entries[7].comment = 'window-B'
  c.entries[7].content = 'window-C'
  await h.edit(a)
  await h.edit(b)
  b.entries[7].order = 101
  await h.edit(b)
  b.entries[7].content = 'stale edit'
  await h.edit(b, 409)
  await h.edit(c, 409)
  await h.edit({ entries: c.entries }, 409)
  await h.connect()('worldinfo/edit', { name: h.name, data: c }, 409)
  await h.post('worldinfo/edit', { name: h.name, data: c }, 409, 'other')
  const stored = await h.read()
  assert.equal(stored.entries[7].comment, 'window-B')
  assert.equal(stored.entries[7].content, 'window-A')
  assert.equal(prepareWorldBookRecall({ worldBook: await h.record(), turn: 2, chat: { messages: [] }, userText: '旧词' }).context, 'window-A')
})

test('world catalog, import, export and delete distinguish host names from independent files', async t => {
  const h = await persistenceFixture(t)
  const books = [h.name, '附加书'].sort()
  assert.deepEqual(await h.post('worldinfo/list'), books)
  assert.deepEqual((await h.post('settings/get')).world_names, books)
  assert.deepEqual(await h.post('worldinfo/list', {}, 200, ''), [])
  const data = { entries: {} }
  await h.post('worldinfo/import', { name: '附加书', data }, 200, '')
  await h.post('worldinfo/get', { name: '附加书' }, 409)
  await h.post('worldinfo/delete', { name: '附加书' }, 409)
  await h.post('worldinfo/delete', { name: '附加书' }, 200, '')
  assert.equal((await h.readExtra()).entries[7].content, '附加正文')
  await h.post('worldinfo/import', { name: h.name, data }, 409)
  await h.post('worldinfo/delete', { name: h.name }, 409)
  assert.equal((await h.read()).entries[7].content, '旧正文')
  const name = '独立副本'
  await h.post('worldinfo/import', { name, data })
  const one = await h.post('worldinfo/get', { name }), two = await h.post('worldinfo/get', { name })
  one.entries[3] = { uid: 3, content: 'compat' }
  await h.post('worldinfo/edit', { name, data: one })
  await h.post('worldinfo/edit', { name, data: two })
  assert.equal((await h.connect()('worldinfo/export', { name })).entries[3].content, 'compat')
  await h.post('worldinfo/delete', { name })
  await h.post('worldinfo/get', { name }, 404)
})

test('HTTP extension settings, host regex reads, conflicts and snapshot restoration share the profile', async t => {
  const h = await persistenceFixture(t)
  const unbound = { extension_settings: { legacy: true } }
  await h.post('settings/save', { extension_settings: { legacy: false } }, 200, '')
  await h.post('settings/save', unbound, 200, '')
  const legacy = await h.post('settings/make-snapshot', {}, 200, '')
  const regex = [{ id: 'global', scriptName: 'probe', findRegex: 'aa', replaceString: 'bb', placement: [2] }]
  const original = { regex, sample: { n: 1 } }
  await h.post('settings/save', { extension_settings: original })
  assert.deepEqual(await h.extensionSettings.read(), original)
  assert.equal((await createTavernRegexSettings({ extensionSettings: h.extensionSettings }).read())[0].id, 'global')
  const get = async () => JSON.parse((await h.post('settings/get')).settings)
  const a = await get(), b = await get()
  const snapshot = await h.post('settings/make-snapshot')
  await h.post('settings/load-snapshot', snapshot, 403, '')
  a.extension_settings.sample.n = 2
  b.extension_settings.sample.n = 3
  await h.post('settings/save', a)
  await h.post('settings/save', b, 409)
  await h.post('settings/save', { extension_settings: { sample: { n: 4 } } }, 409)
  await h.adapter.saveExtensionSettings('audit', { other: 'keep' }, {})
  assert.equal((await get()).extension_settings.sample.n, 2)
  await h.post('settings/restore-snapshot', legacy)
  assert.equal((await h.extensionSettings.read()).sample.n, 2)
  await h.post('settings/restore-snapshot', snapshot)
  assert.deepEqual(await h.extensionSettings.read(), { ...original, other: 'keep' })
  assert.deepEqual(JSON.parse((await h.connect()('settings/get')).settings).extension_settings, await h.extensionSettings.read())
  assert.deepEqual(JSON.parse((await h.post('settings/get', {}, 200, '')).settings), unbound)
})

test('copies of one read retain their original world and settings baselines after a successful save', async t => {
  const h = await persistenceFixture(t)
  const a = await h.get(), b = structuredClone(a), c = structuredClone(a)
  a.entries[7].content = 'new body'
  b.entries[7].comment = 'new comment'
  c.entries[7].content = 'conflicting body'
  await h.edit(a)
  await h.edit(b)
  const stored = (await h.read()).entries[7]
  assert.equal(stored.content, 'new body')
  assert.equal(stored.comment, 'new comment')
  await h.edit(c, 409)

  await h.post('settings/save', { extension_settings: { plugin: 1 } })
  const first = JSON.parse((await h.post('settings/get')).settings)
  const second = structuredClone(first), conflict = structuredClone(first)
  first.extension_settings.plugin = 2
  second.extension_settings.other = 3
  conflict.extension_settings.plugin = 4
  await h.post('settings/save', first)
  await h.post('settings/save', second)
  assert.deepEqual(await h.extensionSettings.read(), { plugin: 2, other: 3 })
  await h.post('settings/save', conflict, 409)
})

async function browserPost(gateway, scriptCard) {
  const src = await readFile(new URL('../tavern-plugin/src/client/st-compat/http-interceptor.js', import.meta.url), 'utf8')
  const install = vm.runInNewContext(src + '\ninstallStCompatHttpInterceptor', { URL, Headers })
  class ScopedMap extends Map {}
  class StructuredCloneMap extends ScopedMap {
    cloneOnGet = true
    cloneOnSet = false
    set(name, value) { return super.set(name, value) }
    get(name) { return structuredClone(super.get(name)) }
  }
  let downloaded, nativeCall
  const worldInfoCache = new StructuredCloneMap()
  class ScopedURL extends URL {
    static createObjectURL(blob) { downloaded = blob; return 'blob:fixture' }
  }
  const win = {
    URL: ScopedURL, Map: ScopedMap, structuredClone, Blob, Headers, Response, TextDecoder, atob,
    JSON: { parse: JSON.parse, stringify: JSON.stringify },
    location: new URL('http://localhost/'), __dshTavernSelectedSessionId: 'audit',
    async fetch(url, init) {
      const result = await dispatchHttp(gateway, { url, headers: Object.fromEntries(init.headers), body: init.body })
      return new Response(result.res.getText(), { status: result.status, headers: result.headers })
    },
  }
  const url = 'http://localhost/scripts/world-info.js'
  install({ window: win, worldInfoCall: () => nativeCall, loadWorldInfoModule: async () => ({ worldInfoCache }) })
  if (scriptCard) {
    const updater = await readFile(new URL('../tavern-plugin/src/client/modules/script-card-update.js', import.meta.url), 'utf8')
    const wrap = vm.runInNewContext(updater + '\ninstallTavernScriptCardUpdate', { URL })
    const options = typeof scriptCard === 'string'
      ? { rpc: async () => ({ card: { name: 'current' }, worldName: scriptCard }) }
      : scriptCard
    wrap({ window: win, ...options })
  }
  const post = async (route, data = {}, status = 200) => {
    const init = data instanceof FormData ? { method: 'POST', body: data }
      : { method: 'POST', body: win.JSON.stringify(data), headers: { 'content-type': 'application/json' } }
    const res = await win.fetch('/api/' + route, init)
    const body = res.headers.get('content-type')?.includes('text/plain') ? await res.text() : await res.json()
    // On success don't consume settings when the caller only reads world_names.
    if (res.status !== status) assert.fail(`Expected ${status}, got ${res.status}: ${JSON.stringify(body)}`)
    return body
  }
  post.readSettings = async () => win.JSON.parse((await post('settings/get')).settings)
  post.worldInfoCache = worldInfoCache
  post.createOtherCache = () => new StructuredCloneMap()
  post.native = (details, ...args) => {
    nativeCall = { url, ...details }
    try {
      return post(...args)
    } finally {
      nativeCall = undefined
    }
  }
  post.download = async (data, worldExport = false) => {
    if (worldExport) {
      nativeCall = { url }
      win.event = { type: 'click', target: { closest: selector => selector === '#world_popup_export' } }
    }
    try {
      const blob = new win.Blob([win.JSON.stringify(data)], { type: 'application/json' })
      win.URL.createObjectURL(blob)
      assert.equal(downloaded, blob)
      return await downloaded.text()
    } finally {
      nativeCall = undefined
      delete win.event
    }
  }
  return post
}

test('native bound world edits read the pending card update and write only after approval', async t => {
  const h = await persistenceFixture(t, true)
  await writeFile(path.join(h.directory, 'chat.json'), JSON.stringify(h.chat))
  const beforeCard = await readFile(h.cardFile, 'utf8')
  const beforeChat = await h.readChat()
  const scriptCard = createScriptCardUpdate({
    presentCardText: async () => ({ document: await h.readCard() }),
    readCardWorkspace: async () => ({ raw: await h.readCard() }),
    readCardImage: async () => undefined,
    replaceCard: async (file, { payload }) => {
      await writeFile(path.join(h.directory, file), payload.text)
      return { path: file }
    },
  })
  let approve = false
  const untouched = async () => {
    assert.equal(await readFile(h.cardFile, 'utf8'), beforeCard)
    assert.deepEqual(await h.readChat(), beforeChat)
    assert.deepEqual(h.chat, beforeChat)
  }
  const post = await browserPost(h.makeGateway(), {
    rpc: async (method, args, session) => {
      assert.equal(session, 'audit')
      if (method === 'getScriptCard') return { path: 'card.json', ...await scriptCard.read('card.json') }
      assert.equal(method, 'replaceScriptCard')
      assert.equal(approve, true)
      await untouched()
      assert.equal(args.world._dshReadVersion, undefined)
      return { card: await scriptCard.replace('card.json', args) }
    },
    ask: async request => {
      await untouched()
      if (!approve) return false
      await request.apply()
      return true
    },
  })
  const read = () => post.native({ read: true }, 'worldinfo/get', { name: h.name })
  const save = data => post.native({ save: true }, 'worldinfo/edit', { name: h.name, data })
  const editor = await read()
  editor.entries[7].content = '暂存的正文'
  await save(editor)
  assert.equal((await read()).entries[7].content, '暂存的正文')
  await untouched()
  await post.native({ remove: true }, 'worldinfo/delete', { name: h.name })
  assert.equal((await read()).entries[7].content, '旧正文')
  await save(editor)
  await post.native({ save: true, rename: true }, 'worldinfo/edit', { name: 'Renamed draft', data: editor }, 409)
  await post.native({ remove: true, rename: true }, 'worldinfo/delete', { name: h.name }, 409)
  await h.connect()('worldinfo/get', { name: 'Renamed draft' }, 404)

  const { card } = await scriptCard.read('card.json')
  const form = new FormData()
  form.set('avatar_url', 'card.json')
  form.set('json_data', JSON.stringify(card))
  await post('characters/edit', form, 409)
  await untouched()
  assert.equal((await read()).entries[7].content, '暂存的正文')

  approve = true
  await post('characters/edit', form)
  assert.equal((await h.read()).entries[0].content, '暂存的正文')
  assert.deepEqual(await h.readChat(), beforeChat)
  assert.equal((await scriptCard.read('card.json')).world.entries[7].content, '暂存的正文')
})

test('native rename with the card facade renames independent files and preserves a bound source', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway(), h.name)
  const source = 'Original notes', target = 'Renamed notes'
  const data = { entries: { 0: { uid: 0, content: 'notes' } } }
  await h.post('worldinfo/import', { name: source, data })
  const loaded = await post.native({ read: true }, 'worldinfo/get', { name: source })
  await post.native({ save: true, rename: true }, 'worldinfo/edit', { name: target, data: loaded })
  await post.native({ remove: true, rename: true }, 'worldinfo/delete', { name: source })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: target }), data)
  await h.connect()('worldinfo/get', { name: source }, 404)

  const bound = await post.native({ read: true }, 'worldinfo/get', { name: h.name })
  await post.native({ save: true, rename: true }, 'worldinfo/edit', { name: 'Moved binding', data: bound }, 409)
  await post.native({ remove: true, rename: true }, 'worldinfo/delete', { name: h.name }, 409)
  await h.connect()('worldinfo/get', { name: 'Moved binding' }, 404)
  assert.equal((await h.read()).entries[7].content, '旧正文')
})

test('the gateway refuses to rename another book bound to the same card', async t => {
  const h = await createHelperWorldbookHost(false, true)
  t.after(h.cleanup)
  const gateway = createStCompatGateway({ dataRoot: h.directory, tavernScriptHostAdapter: h.adapter })
  const post = await browserPost(gateway, '审计书')
  const name = '附加书'
  const data = await post.native({ read: true }, 'worldinfo/get', { name })
  await post.native({ save: true, rename: true }, 'worldinfo/edit', { name: 'Renamed additional book', data }, 409)
  await post.native({ remove: true, rename: true }, 'worldinfo/delete', { name }, 409)
  await post('worldinfo/get', { name: 'Renamed additional book' }, 404)
  assert.equal((await h.readExtra()).entries[7].content, '附加正文')
})

test('native settings payloads without extra fields use the reading window and keep conflict checks', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { extension_settings: { sample: 1 } })
  const gateway = h.makeGateway()
  const a = await browserPost(gateway), b = await browserPost(gateway)
  const settings = async p => (await p.readSettings()).extension_settings
  const one = await settings(a), two = await settings(b)
  one.sample = 2
  await a('settings/save', { extension_settings: one, power_user: { theme: 'A' } })
  one.sample = 3
  await a('settings/save', { extension_settings: one, power_user: { theme: 'B' } })
  await b('settings/get') // A world list refresh does not replace the open settings editor.
  two.sample = 4
  await b('settings/save', { extension_settings: two }, 409)
  assert.ok((await b('settings/get')).world_names.includes(h.name))
  await b('settings/save', { extension_settings: two }, 409)
  assert.deepEqual(await h.extensionSettings.read(), { sample: 3 })
  const fresh = JSON.parse((await h.connect()('settings/get')).settings)
  assert.equal(fresh.power_user.theme, 'B')
  const retry = await settings(b)
  retry.sample = 5
  await b('settings/save', { extension_settings: retry })
  assert.equal((await h.extensionSettings.read()).sample, 5)
})

test('native new world, cached edits and save-as followed by deletion preserve all entries', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const name = 'original', target = 'renamed', data = { entries: {} }
  await post('worldinfo/edit', { name, data })
  data.entries[2] = { uid: 2, content: 'one' }
  await post('worldinfo/edit', { name, data })
  data.entries[2].content = 'two'
  await post('worldinfo/edit', { name, data })
  const book = await post('worldinfo/get', { name })
  assert.equal(book.entries[2].content, 'two')
  await post('worldinfo/edit', { name: target, data: book })
  await post('worldinfo/delete', { name })
  await h.post('worldinfo/get', { name }, 404)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: target }), { entries: data.entries })
  book.entries[2].content = 'three'
  await post('worldinfo/edit', { name: target, data: book })
  assert.equal((await h.post('worldinfo/export', { name: target })).entries[2].content, 'three')
})

test('a failed native rename cannot delete the source or overwrite the destination', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const name = 'old', target = 'busy'
  const data = { entries: { 1: { uid: 1, content: 'source' } } }
  await post('worldinfo/import', { name, data })
  await post('worldinfo/import', { name: target, data: { entries: {} } })
  const book = await post('worldinfo/get', { name })
  await post('worldinfo/edit', { name: target, data: book }, 409)
  await post('worldinfo/delete', { name }, 409)
  assert.deepEqual(await h.post('worldinfo/export', { name }), data)
  assert.deepEqual(await h.post('worldinfo/export', { name: target }), { entries: {} })
})

test('raw rename preserves a changed source and rejects deletion after a failed copy', async t => {
  const h = await persistenceFixture(t)
  const name = 'source'
  const data = { entries: { 1: { uid: 1, content: 'before' } } }
  await h.post('worldinfo/import', { name, data })
  const source = await h.post('worldinfo/get', { name })
  const other = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: 'renamed', data: source })
  other.entries[1].content = 'after'
  await h.post('worldinfo/edit', { name, data: other })
  await h.post('worldinfo/delete', { name }, 409)
  assert.deepEqual(await h.post('worldinfo/export', { name: 'renamed' }), data)
  const latest = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: 'renamed', data: latest }, 409)
  await h.post('worldinfo/get', { name }) // another reader cannot cancel the failed copy
  await h.post('worldinfo/delete', { name }, 409)
  assert.equal((await h.post('worldinfo/get', { name })).entries[1].content, 'after')
  await h.post('worldinfo/edit', { name: 'temporary', data: latest })
  await h.post('worldinfo/get', { name })
  await h.post('worldinfo/delete', { name: 'temporary' })
  await h.post('worldinfo/delete', { name }, 409)
  assert.equal((await h.post('worldinfo/get', { name })).entries[1].content, 'after')
})

test('a rebuilt gateway retains the source after a failed raw worldbook copy', async t => {
  const h = await persistenceFixture(t)
  const name = 'Source', target = 'Occupied'
  const original = { entries: { 1: { uid: 1, content: 'source text' } } }
  const occupied = { entries: { 2: { uid: 2, content: 'other writer' } } }
  await h.post('worldinfo/import', { name, data: original })
  await h.post('worldinfo/import', { name: target, data: occupied })
  const before = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: target, data: before }, 409)
  await h.post('worldinfo/delete', { name }, 409)

  const reopened = h.connect()
  await reopened('worldinfo/delete', { name }, 409)
  assert.deepEqual(await reopened('worldinfo/export', { name }), original)
  assert.deepEqual(await reopened('worldinfo/export', { name: target }), occupied)
  const fresh = await reopened('worldinfo/get', { name })
  await reopened('worldinfo/edit', { name: 'Another copy', data: fresh })
  // The delayed name-only request cannot consume a different copy's result.
  await reopened('worldinfo/delete', { name }, 409)
  const confirmed = await reopened('worldinfo/get', { name })
  await reopened('worldinfo/delete', { name, _dshReadVersion: confirmed._dshReadVersion })
  await reopened('worldinfo/get', { name }, 404)
  assert.deepEqual(await reopened('worldinfo/export', { name: 'Another copy' }), original)
  await reopened('worldinfo/delete', { name: target })
})

test('a native cached rename cannot borrow the destination receipt from a different new book', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway()
  const a = await browserPost(gateway), b = await browserPost(gateway)
  const x = { entries: { 7: { uid: 7, content: 'only X' } } }
  const y = { entries: { 7: { uid: 7, content: 'only Y' } } }
  await a('worldinfo/edit', { name: 'X', data: x })
  await a('worldinfo/edit', { name: 'Y', data: y })
  await a('worldinfo/get', { name: 'X' }) // an independent reader in the same tab
  await a('worldinfo/edit', { name: 'Y', data: x }, 409)
  await a('worldinfo/edit', { name: 'Y', data: { entries: { 7: { content: 'only X', uid: 7 } } } }, 409)
  await b('worldinfo/get', { name: 'X' })
  await a('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), { entries: x.entries })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Y' }), { entries: y.entries })
  const confirmed = await a('worldinfo/get', { name: 'X' })
  await a('worldinfo/delete', { name: 'X', _dshReadVersion: confirmed._dshReadVersion })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Y' }), { entries: y.entries })
})

test('a cached read survives two consecutive renames and subsequent edits', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await post('worldinfo/import', { name: 'X', data: { entries: {} } })
  const data = await post('worldinfo/get', { name: 'X' })
  for (const [from, to] of [['X', 'Y'], ['Y', 'Z']]) {
    await post('worldinfo/edit', { name: to, data })
    await post('worldinfo/delete', { name: from })
  }
  data.entries[7] = { uid: 7, content: 'final' }
  await post('worldinfo/edit', { name: 'Z', data })
  assert.equal((await h.connect()('worldinfo/export', { name: 'Z' })).entries[7].content, 'final')
})

test('copying an old clone must not delete newer edits made in the same tab', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await post('worldinfo/import', { name: 'X', data: { entries: { 7: { uid: 7, content: 'old' } } } })
  const data = await post('worldinfo/get', { name: 'X' }), old = structuredClone(data)
  data.entries[7].content = 'edit'
  await post('worldinfo/edit', { name: 'X', data })
  await post('worldinfo/get', { name: 'X' })
  data.entries[7].content = 'latest'
  await post('worldinfo/edit', { name: 'X', data })
  await post('worldinfo/edit', { name: 'Y', data: old })
  await post('worldinfo/delete', { name: 'X' }, 409)
  assert.equal((await h.connect()('worldinfo/export', { name: 'X' })).entries[7].content, 'latest')
  assert.equal((await h.connect()('worldinfo/export', { name: 'Y' })).entries[7].content, 'old')
})

test('another window using the same template does not create a rename or block deletion', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const data = { entries: { 7: { uid: 7, content: 'template' } } }
  await a('worldinfo/edit', { name: 'X', data: structuredClone(data) })
  await b('worldinfo/edit', { name: 'Y', data })
  data.entries[7].content = 'edited'
  await b('worldinfo/edit', { name: 'Y', data })
  await a('worldinfo/edit', { name: 'Y', data: { entries: {} } }, 409)
  await a('worldinfo/delete', { name: 'X' })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Y' }), { entries: data.entries })
})

test('a staged card update cannot swallow a rename or discard a real settings read', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway(), h.name)
  const data = { entries: { 7: { uid: 7, content: 'only copy' } } }
  await post('worldinfo/edit', { name: 'X', data })
  await post('worldinfo/edit', { name: h.name, data }, 409)
  await post('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), { entries: data.entries })
  await post('worldinfo/edit', { name: h.name, data: { entries: {} } })
  await h.post('settings/save', { extension_settings: { n: 1 } })
  const settings = await post.readSettings()
  settings.extension_settings.n = 2
  await post('settings/save', { extension_settings: settings.extension_settings })
  assert.equal((await h.extensionSettings.read()).n, 2)
})

test('a same-window clone cannot revert previously saved text when editing a comment', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const data = await post('worldinfo/get', { name: h.name }), clone = structuredClone(data), conflict = structuredClone(data)
  data.entries[7].content = 'keep'
  await post('worldinfo/edit', { name: h.name, data })
  clone.entries[7].comment = 'also keep'
  await post('worldinfo/edit', { name: h.name, data: clone })
  const stored = (await h.connect()('worldinfo/export', { name: h.name })).entries[7]
  assert.equal(stored.content, 'keep')
  assert.equal(stored.comment, 'also keep')
  conflict.entries[7].content = 'stale'
  await post('worldinfo/edit', { name: h.name, data: conflict }, 409)
  data.entries[7].content = 'next'
  await post('worldinfo/edit', { name: h.name, data })
  const next = (await h.connect()('worldinfo/export', { name: h.name })).entries[7]
  assert.equal(next.content, 'next')
  assert.equal(next.comment, 'also keep')
})

test('undoing one field of an active book keeps other edits without restoring the undone value', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const data = await post('worldinfo/get', { name: h.name })
  const original = data.entries[7].content
  Object.assign(data.entries[7], { content: 'draft', comment: 'keep comment' })
  await post('worldinfo/edit', { name: h.name, data })
  data.entries[7].content = original
  await post('worldinfo/edit', { name: h.name, data })
  const stored = (await h.connect()('worldinfo/export', { name: h.name })).entries[7]
  assert.equal(stored.content, original)
  assert.equal(stored.comment, 'keep comment')
})

test('repeated world list refreshes and saves of the original settings object keep a valid baseline', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await h.post('settings/save', { power_user: { size: 1 }, extension_settings: { n: 1 } })
  const data = await post.readSettings()
  for (let n = 0; n < 130; n++) assert.ok((await post('settings/get')).world_names.includes(h.name))
  for (const n of [2, 3]) {
    data.power_user.size = data.extension_settings.n = n
    await post('settings/save', data)
  }
  const stored = JSON.parse((await h.connect()('settings/get')).settings)
  assert.equal(stored.power_user.size, 3)
  assert.equal(stored.extension_settings.n, 3)
  data.power_user.size = 1
  await post('settings/save', data)
  const undone = JSON.parse((await h.connect()('settings/get')).settings)
  assert.equal(undone.power_user.size, 1)
  assert.equal(undone.extension_settings.n, 3)
})

test('active settings and world edits survive more saves than the read cache holds', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await post('worldinfo/import', { name: 'X', data: { entries: {} } })
  const data = await post('worldinfo/get', { name: 'X' })
  const settings = await post.readSettings()
  await post('worldinfo/edit', { name: 'middle', data })
  await post('worldinfo/delete', { name: 'X' })
  for (let i = 1; i <= 130; i++) {
    settings.power_user = { size: i }
    data.entries[7] = { uid: 7, content: String(i) }
    await post('settings/save', settings)
    await post('worldinfo/edit', { name: 'middle', data })
  }
  await post('worldinfo/edit', { name: 'Y', data })
  await post('worldinfo/delete', { name: 'middle' })
  assert.equal(JSON.parse((await h.connect()('settings/get')).settings).power_user.size, 130)
  assert.deepEqual((await h.connect()('worldinfo/export', { name: 'Y' })).entries, data.entries)
})

test('creating two blank books does not bind their later edits or deletions together', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const x = { entries: {} }, y = { entries: {} }
  await post('worldinfo/edit', { name: 'X', data: x })
  await post('worldinfo/edit', { name: 'Y', data: y })
  await post('worldinfo/delete', { name: 'X' })
  y.entries[7] = { uid: 7, content: 'Y' }
  await post('worldinfo/edit', { name: 'Y', data: y })
  await h.connect()('worldinfo/get', { name: 'X' }, 404)
  assert.equal((await h.connect()('worldinfo/export', { name: 'Y' })).entries[7].content, 'Y')
})

test('a cached new book can be saved again after a successful rename without reopening', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const data = { entries: { 7: { uid: 7, content: 'keep' } } }
  await post('worldinfo/edit', { name: 'X', data })
  await post('worldinfo/edit', { name: 'Y', data })
  await post('worldinfo/delete', { name: 'X' })
  await post('worldinfo/edit', { name: 'Y', data })
  data.entries[7].content = 'updated'
  await post('worldinfo/edit', { name: 'Y', data })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Y' }), { entries: data.entries })
})

test('a second window reading the source and removing the copy cannot leave both names missing', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway()
  const a = await browserPost(gateway), b = await browserPost(gateway)
  const name = 'source', target = 'target'
  const data = { entries: { 7: { uid: 7, content: 'only copy' } } }
  await a('worldinfo/edit', { name, data })
  const book = await a('worldinfo/get', { name })
  await a('worldinfo/edit', { name: target, data: book })
  await b('worldinfo/get', { name })
  await b('worldinfo/delete', { name: target })
  await a('worldinfo/delete', { name }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), { entries: data.entries })
})

test('an intervening read in the copying tab cannot release the pending delete', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const data = { entries: { 7: { uid: 7, content: 'only copy' } } }
  await a('worldinfo/import', { name: 'X', data })
  const book = await a('worldinfo/get', { name: 'X' })
  await a('worldinfo/edit', { name: 'Y', data: book })
  await a('worldinfo/get', { name: 'X' })
  await b('worldinfo/delete', { name: 'Y' })
  await a('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), data)
  await a('worldinfo/import', { name: 'Y', data: { entries: {} } })
  await a('worldinfo/edit', { name: 'Y', data: book }, 409)
  await a('worldinfo/get', { name: 'X' })
  await a('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), data)
  const confirmed = await a('worldinfo/get', { name: 'X' })
  await a('worldinfo/delete', { name: 'X', _dshReadVersion: confirmed._dshReadVersion })
})

test('a different window copying the same source cannot authorize the first rename', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const data = { entries: { 7: { uid: 7, content: 'original' } } }
  await a('worldinfo/import', { name: 'X', data })
  const x = await a('worldinfo/get', { name: 'X' }), y = await b('worldinfo/get', { name: 'X' })
  await a('worldinfo/edit', { name: 'Y', data: x })
  y.entries[7].content = 'changed'
  await b('worldinfo/edit', { name: 'Z', data: y })
  await b('worldinfo/delete', { name: 'Y' })
  await a('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), data)
})

test('an expired copy token cannot fall back to deleting a newer read in the same tab', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const data = { entries: { 7: { uid: 7, content: 'only copy' } } }
  await a('worldinfo/import', { name: 'X', data })
  const book = await a('worldinfo/get', { name: 'X' })
  await a('worldinfo/get', { name: 'X' })
  for (let i = 0; i < 127; i++) await b('worldinfo/get', { name: 'X' })
  await a('worldinfo/edit', { name: 'Y', data: book }, 409)
  await a('worldinfo/delete', { name: 'X' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'X' }), data)
})

test('a clone saved first does not advance the editor that was originally read', async t => {
  const h = await persistenceFixture(t)
  const a = await browserPost(h.makeGateway())
  const data = await a('worldinfo/get', { name: h.name }), clone = structuredClone(data)
  clone.entries[7].content = 'from clone'
  await a('worldinfo/edit', { name: h.name, data: clone })
  clone.entries[7].content = 'second from clone'
  await a('worldinfo/edit', { name: h.name, data: clone })
  data.entries[7].comment = 'from editor'
  await a('worldinfo/edit', { name: h.name, data })
  const entry = (await h.connect()('worldinfo/export', { name: h.name })).entries[7]
  assert.equal(entry.content, 'second from clone')
  assert.equal(entry.comment, 'from editor')
  clone.entries[7].content = 'third from clone'
  await a('worldinfo/edit', { name: h.name, data: clone })
  const latest = (await h.connect()('worldinfo/export', { name: h.name })).entries[7]
  assert.equal(latest.content, 'third from clone')
  assert.equal(latest.comment, 'from editor')
})

test('two identical settings reads in one tab do not authorize each other to overwrite a field', async t => {
  const h = await persistenceFixture(t)
  const a = await browserPost(h.makeGateway())
  await h.post('settings/save', { power_user: { n: 1 }, extension_settings: { n: 1 } })
  const first = await a.readSettings()
  const second = await a.readSettings()
  first.power_user.n = first.extension_settings.n = 2
  second.power_user.n = second.extension_settings.n = 3
  await a('settings/save', first)
  await a('settings/save', second, 409)
  const saved = JSON.parse((await h.connect()('settings/get')).settings)
  assert.equal(saved.power_user.n, 2)
  assert.equal(saved.extension_settings.n, 2)
})

test('undoing a setting and changing a different one in one save persists both changes', async t => {
  const h = await persistenceFixture(t)
  const a = await browserPost(h.makeGateway())
  await h.post('settings/save', { power_user: { size: 1, theme: 'old' } })
  const data = await a.readSettings()
  data.power_user.size = 2
  await a('settings/save', data)
  data.power_user = { size: 1, theme: 'new' }
  await a('settings/save', data)
  assert.deepEqual(JSON.parse((await h.connect()('settings/get')).settings).power_user, data.power_user)
})

test('two settings editors in one tab can alternate disjoint saves without borrowing versions', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await h.post('settings/save', { power_user: { size: 1, theme: 'old' } })
  const first = await post.readSettings()
  const second = await post.readSettings()
  for (const n of [2, 3]) {
    first.power_user.size = n
    await post('settings/save', first)
    second.power_user.theme = 'new' + n
    await post('settings/save', second)
  }
  const saved = JSON.parse((await h.connect()('settings/get')).settings)
  assert.deepEqual(saved.power_user, { size: 3, theme: 'new3' })
})

test('native cached saves advance only the matching window and document for independent and host books', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway()
  const a = await browserPost(gateway), b = await browserPost(gateway)
  await a('worldinfo/import', { name: 'local', data: { entries: { 7: { uid: 7, content: 'start' } } } })
  for (const name of ['local', h.name]) {
    const data = await a('worldinfo/get', { name })
    const other = await b('worldinfo/get', { name })
    for (const content of ['one', 'two', 'three']) {
      data.entries[7].content = content
      await a('worldinfo/edit', { name, data })
    }
    other.entries[7].content = 'stale'
    await b('worldinfo/edit', { name, data: other }, 409)
    assert.equal((await h.connect()('worldinfo/export', { name })).entries[7].content, 'three')
  }
})

test('ordinary and extension settings merge disjoint edits and reject conflicts before changing either store', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { power_user: { theme: 'old', size: 1 }, extension_settings: { sample: 1 } })
  const read = async () => JSON.parse((await h.post('settings/get')).settings)
  const a = await read(), b = await read(), c = await read()
  a.power_user.theme = 'new'
  await h.post('settings/save', a)
  b.extension_settings.sample = 2
  await h.post('settings/save', b)
  assert.equal((await read()).power_user.theme, 'new')
  c.power_user.theme = 'conflict'
  c.extension_settings.other = 'do not commit'
  await h.post('settings/save', c, 409)
  assert.deepEqual(await h.extensionSettings.read(), { sample: 2 })
  a.extension_settings.sample = 3
  a.power_user.size = 9
  await h.post('settings/save', a, 409)
  assert.deepEqual((await read()).power_user, { theme: 'new', size: 1 })
  b.power_user.size = 2
  await h.post('settings/save', b)
  assert.deepEqual((await read()).power_user, { theme: 'new', size: 2 })
})

test('failed blank and invalid raw copies retain the original until an explicit delete', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const name = 'Blank', target = 'Target', blank = { entries: {} }
  await a('worldinfo/edit', { name, data: blank })
  await a('worldinfo/list')
  const concurrent = { entries: { 7: { uid: 7, content: 'target content' } } }
  await b('worldinfo/edit', { name: target, data: concurrent })
  await a('worldinfo/edit', { name: target, data: blank }, 409)
  await a('worldinfo/delete', { name }, 409)
  assert.deepEqual(await a('worldinfo/export', { name }), { entries: blank.entries })
  assert.deepEqual(await a('worldinfo/export', { name: target }), { entries: concurrent.entries })
  // Use the original raw HTTP path, with a readable copy source and an invalid payload.
  const rawSource = await h.post('worldinfo/get', { name: target })
  await h.post('worldinfo/edit', { name: 'Invalid', data: { ...rawSource, entries: null } }, 400)
  await h.post('worldinfo/delete', { name: target }, 409)
  assert.deepEqual(await h.post('worldinfo/export', { name: target }), { entries: concurrent.entries })
  const fresh = await h.post('worldinfo/get', { name: target })
  await h.post('worldinfo/delete', { name: target, _dshReadVersion: fresh._dshReadVersion })
  await h.post('worldinfo/get', { name: target }, 404)
  const confirmed = await a('worldinfo/get', { name })
  await a('worldinfo/delete', { name, _dshReadVersion: confirmed._dshReadVersion })
  await a('worldinfo/get', { name }, 404)
})

test('two copies of a worldbook receipt can edit separately and reject overlapping edits', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const source = await post('worldinfo/get', { name: h.name })
  const a = structuredClone(source), b = structuredClone(source), conflicting = structuredClone(source)
  a.entries[7].content = 'A'
  b.entries[7].comment = 'B'
  conflicting.entries[7].content = 'stale'
  await post('worldinfo/edit', { name: h.name, data: a })
  await post('worldinfo/edit', { name: h.name, data: b })
  await post('worldinfo/edit', { name: h.name, data: conflicting }, 409)
  const stored = (await h.read()).entries[7]
  assert.equal(stored.content, 'A')
  assert.equal(stored.comment, 'B')
})

test('unversioned cached copies cannot overwrite a created book and explicit common reads can merge', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  const name = 'Created', original = { entries: {} }
  const created = await post('worldinfo/edit', { name, data: original })
  const a = { entries: {} }, b = { entries: {} }
  a.entries[1] = { uid: 1, content: 'first' }
  b.entries[2] = { uid: 2, content: 'second' }
  await post('worldinfo/edit', { name, data: a }, 409)
  await post('worldinfo/edit', { name, data: b }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), { entries: original.entries })
  a._dshReadVersion = b._dshReadVersion = created._dshReadVersion
  await Promise.all([post('worldinfo/edit', { name, data: a }), post('worldinfo/edit', { name, data: b })])
  assert.deepEqual((await h.connect()('worldinfo/export', { name })).entries, { ...a.entries, ...b.entries })
  const fresh = await post('worldinfo/get', { name })
  await post('worldinfo/delete', { name, _dshReadVersion: fresh._dshReadVersion })
})

test('native cache clones carry the persisted creation and rename receipts', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), post = await browserPost(gateway)
  // StructuredCloneMap in the two pinned ST versions: cloneOnSet false, cloneOnGet true.
  const cache = post.worldInfoCache
  const readCache = name => cache.get(name)
  async function save(name, data, status = 200, rename = false) {
    cache.set(name, data)
    return await post.native({ save: true, rename }, 'worldinfo/edit', { name, data }, status)
  }
  async function remove(name, status = 200) {
    await post.native({ remove: true, rename: true }, 'worldinfo/delete', { name }, status)
    if (status === 200) cache.delete(name)
  }
  const created = await save('A', { entries: {} })
  const first = readCache('A')
  assert.equal(first._dshReadVersion, created._dshReadVersion)
  first.entries[7] = { uid: 7, content: 'cached story' }
  await save('A', first)
  const disk = { entries: first.entries }
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'A' }), disk)

  const renaming = readCache('A'), alias = renaming._dshReadVersion
  const copied = await save('B', renaming, 200, true)
  assert.equal(readCache('B')._dshReadVersion, copied._dshReadVersion)
  assert.equal(readCache('A')._dshReadVersion, alias)
  // A raw delete and a receipt for the old name cannot complete an explicit copy.
  for (const body of [{ name: 'A' }, { name: 'A', _dshReadVersion: alias }]) {
    const res = await dispatchHttp(gateway, { url: '/api/worldinfo/delete', body, headers: { 'x-dsh-tavern-session-id': 'audit' } })
    assert.equal(res.status, 409)
  }
  await remove('A')
  assert.equal(readCache('B')._dshReadVersion, copied._dshReadVersion)
  await h.connect()('worldinfo/get', { name: 'A' }, 404)

  const stale = { ...readCache('B'), _dshReadVersion: alias }
  await save('Stale alias target', stale, 409, true)
  await remove('B', 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'B' }), disk)
  await h.connect()('worldinfo/get', { name: 'Stale alias target' }, 404)
  await post('worldinfo/get', { name: 'B' })

  await save('Occupied', { entries: {} })
  await save('Occupied', readCache('B'), 409, true)
  await remove('B', 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'B' }), disk)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Occupied' }), { entries: {} })
  const renamed = await save('C', readCache('B'), 200, true)
  await remove('B')
  assert.equal(readCache('C')._dshReadVersion, renamed._dshReadVersion)
  await h.connect()('worldinfo/get', { name: 'B' }, 404)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'C' }), disk)

  // A user can reuse a name after renaming and explicitly delete the new book.
  const reused = { entries: { 8: { uid: 8, content: 'new notebook' } } }
  await save('A', reused)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'A' }), { entries: reused.entries })
  await post.native({ remove: true }, 'worldinfo/delete', { name: 'A' })
  await h.connect()('worldinfo/get', { name: 'A' }, 404)
  await post.native({ remove: true }, 'worldinfo/delete', { name: 'C' })
  await post.native({ remove: true }, 'worldinfo/delete', { name: 'Occupied' })
  await h.connect()('worldinfo/get', { name: 'C' }, 404)
  await h.connect()('worldinfo/get', { name: 'Occupied' }, 404)
})

test('a later copy from the same window cannot complete a failed rename', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), post = await browserPost(gateway)
  const name = 'Source', disk = { entries: { 7: { uid: 7, content: 'retained' } } }
  await post('worldinfo/edit', { name: 'Occupied', data: { entries: {} } })
  const created = await post('worldinfo/edit', { name, data: structuredClone(disk) })
  const read = { ...disk, _dshReadVersion: created._dshReadVersion }
  await post('worldinfo/edit', { name: 'Occupied', data: structuredClone(read) }, 409)
  const copy = await post('worldinfo/edit', { name: 'Other copy', data: structuredClone(read) })
  await post('worldinfo/delete', { name }, 409)
  await post('worldinfo/edit', { name: 'Third copy', data: structuredClone(read) })
  await post('worldinfo/delete', { name }, 409)
  const fresh = await post('worldinfo/get', { name })
  await post('worldinfo/delete', { name }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), disk)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Other copy' }), disk)
  // A receipt for that copy cannot authorize a different source or an old alias.
  const invalid = await dispatchHttp(gateway, {
    url: '/api/worldinfo/delete', body: { name: 'Occupied' },
    headers: { 'x-dsh-tavern-session-id': 'audit', 'x-dsh-rename-version': copy._dshReadVersion },
  })
  assert.equal(invalid.status, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Occupied' }), { entries: {} })
  await post('worldinfo/delete', { name, _dshReadVersion: fresh._dshReadVersion })
  await h.connect()('worldinfo/get', { name }, 404)
})

async function postCompatWorldInfo(gateway, action, body, status = 200, headers = {}) {
  const result = await dispatchHttp(gateway, {
    url: '/api/worldinfo/' + action, body, headers: { 'x-dsh-tavern-session-id': 'audit', ...headers },
  })
  assert.equal(result.status, status, result.res.getText())
  return result.res.getJson()
}

async function startWorldInfoGateway(t, dataRoot, { pauseAfterPublishing } = {}) {
  const gatewayUrl = new URL('../tavern-plugin/lib/st-compat/http-gateway.js', import.meta.url).href
  const storageUrl = new URL('../tavern-plugin/lib/st-compat/storage.js', import.meta.url).href
  const program = `
    import { createServer } from 'node:http'
    import { once } from 'node:events'
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    import path from 'node:path'
    async function pause(point) {
      process.send(point)
      await once(process, 'message')
    }
    const unlink = fs.unlink
    fs.unlink = async (file, ...args) => {
      if (path.basename(file) === 'RaceSource.json') await pause('before source unlink')
      return unlink(file, ...args)
    }
    syncBuiltinESMExports()
    const { createStCompatGateway } = await import(${JSON.stringify(gatewayUrl)})
    const { createStCompatStorage } = await import(${JSON.stringify(storageUrl)})
    const dataRoot = process.argv[1]
    const storage = createStCompatStorage({ dataRoot, async promoteFile(temp, target) {
      await fs.rename(temp, target)
      if (path.basename(target) === ${JSON.stringify(pauseAfterPublishing)}) await pause('after worldbook publication')
    } })
    const gateway = createStCompatGateway({ dataRoot, storage })
    const server = createServer(async (req, res) => {
      if (req.headers['x-test-pause-before-dispatch']) await pause('before request dispatch')
      await gateway.handleRequest(req, res)
    })
    server.listen(0, '127.0.0.1', () => process.send(server.address().port))
  `
  const child = spawn(process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath, [
    '--input-type=module', '-e', program, dataRoot,
  ], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const exit = once(child, 'exit')
  const messages = on(child, 'message')
  const next = () => Promise.race([
    messages.next().then(({ value }) => value[0]),
    exit.then(([code, signal]) => { throw new Error(`Worldbook gateway exited with ${code ?? signal}`) }),
  ])
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exit
  })
  const port = await next()
  async function post(action, body, headers = {}) {
    const response = await fetch(`http://127.0.0.1:${port}/api/worldinfo/${action}`, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'x-dsh-tavern-session-id': 'audit', ...headers },
    })
    return { status: response.status, body: await response.json() }
  }
  return { post, next, resume: () => child.send('resume') }
}

test('a cross-process read during worldbook publication returns an editable receipt', { timeout: 12_000 }, async t => {
  const h = await persistenceFixture(t)
  const other = await startWorldInfoGateway(t, h.directory, { pauseAfterPublishing: 'Shared.json' })
  const name = 'Shared'
  await h.post('worldinfo/import', { name, data: { entries: { 7: { uid: 7, content: 'old', comment: 'old' } } } })
  const otherEditor = (await other.post('get', { name })).body
  otherEditor.entries[7].comment = 'from child'
  const syncPoint = other.next()
  const write = other.post('edit', { name, data: otherEditor })
  assert.equal(await Promise.race([syncPoint, write]), 'after worldbook publication')
  const reading = h.post('worldinfo/get', { name })
  try {
    await Promise.race([reading, delay(100)])
  } finally {
    other.resume()
  }
  assert.equal((await write).status, 200)
  const editor = await reading
  assert.equal(editor.entries[7].comment, 'from child')
  editor.entries[7].content = 'from parent'
  await h.post('worldinfo/edit', { name, data: editor })
  const { body } = await other.post('export', { name })
  assert.deepEqual(body.entries[7], { uid: 7, content: 'from parent', comment: 'from child' })
})

for (const withLegacyLock of [false, true]) {
  test(`independent gateways can merge edits to legacy files (${withLegacyLock ? 'existing lock file' : 'no lock file'})`, { timeout: 12_000 }, async t => {
    const h = await persistenceFixture(t)
    const name = 'Legacy'
    const worldInfo = createStCompatStorage({ dataRoot: h.directory }).areaDir('worldinfo')
    await mkdir(worldInfo, { recursive: true })
    const entries = { 7: { uid: 7, content: 'old', comment: 'old' } }
    await writeFile(path.join(worldInfo, 'Legacy.json'), JSON.stringify({ entries }))
    if (withLegacyLock) {
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      const db = new DatabaseSync(path.join(worldInfo, '.worldinfo-mutations.sqlite'))
      db.close()
    }
    const other = await startWorldInfoGateway(t, h.directory)
    const parentEdit = await h.post('worldinfo/get', { name })
    const childEdit = (await other.post('get', { name })).body
    childEdit.entries[7].comment = 'child comment'
    assert.equal((await other.post('edit', { name, data: childEdit })).status, 200)
    parentEdit.entries[7].content = 'parent content'
    await h.post('worldinfo/edit', { name, data: parentEdit })
    const { body } = await other.post('export', { name })
    assert.deepEqual(body.entries[7], { uid: 7, content: 'parent content', comment: 'child comment' })
  })
}

test('independent gateway processes merge disjoint fields and reject replaced books', { timeout: 12000 }, async t => {
  const h = await persistenceFixture(t)
  const other = await startWorldInfoGateway(t, h.directory)
  const name = 'Shared'
  const original = { entries: { 7: { uid: 7, content: 'old', comment: 'old' } } }
  await h.post('worldinfo/import', { name, data: original })
  const editor = await h.post('worldinfo/get', { name })
  const competing = (await other.post('get', { name })).body
  competing.entries[7].comment = 'from child'
  assert.equal((await other.post('edit', { name, data: competing })).status, 200)
  editor.entries[7].content = 'from parent'
  await h.post('worldinfo/edit', { name, data: editor })
  assert.deepEqual((await other.post('export', { name })).body.entries[7], { uid: 7, content: 'from parent', comment: 'from child' })

  const stale = await h.post('worldinfo/get', { name })
  const replaces = (await other.post('get', { name })).body
  replaces.entries[7].content = 'same-field winner'
  assert.equal((await other.post('edit', { name, data: replaces })).status, 200)
  stale.entries[7].content = 'same-field loser'
  await h.post('worldinfo/edit', { name, data: stale }, 409)

  const previous = await h.post('worldinfo/get', { name })
  const bytes = (await other.post('export', { name })).body
  assert.equal((await other.post('delete', { name })).status, 200)
  assert.equal((await other.post('import', { name, data: bytes })).status, 200)
  previous.entries[7].comment = 'from obsolete instance'
  await h.post('worldinfo/edit', { name, data: previous }, 409)
  assert.deepEqual((await other.post('export', { name })).body, bytes)
})

for (const action of ['delete', 'edit']) {
  for (const renameFirst of [false, true]) {
    test(`worldbook receipt deletion and target ${action} serialize across processes (${renameFirst ? 'rename' : 'target write'} first)`, { timeout: 12_000 }, async t => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'st-worldinfo-rename-race-'))
      const a = await startWorldInfoGateway(t, dataRoot)
      t.after(() => rm(dataRoot, { recursive: true, force: true }))
      const b = createStCompatGateway({ dataRoot })
      const source = 'RaceSource', target = 'RaceTarget'
      const book = { entries: { 7: { uid: 7, content: 'source' } } }
      const replacement = { entries: { 8: { uid: 8, content: 'replacement' } } }
      const post = (...args) => postCompatWorldInfo(b, ...args)
      await post('import', { name: source, data: book })
      const read = await a.post('get', { name: source })
      assert.equal(read.status, 200)
      const copy = await a.post('edit', { name: target, data: read.body })
      assert.equal(copy.status, 200)
      const competingRead = await post('get', { name: source })
      await post('edit', { name: target, data: competingRead }, 409)
      const storage = createStCompatStorage({ dataRoot })
      assert.equal(await storage.readJson('worldinfo-copy-fences/RaceSource.json.shared'), true)
      assert.equal((await a.post('delete', { name: source })).status, 409)

      const { _dshReadVersion } = await post('get', { name: target })
      const body = action === 'delete' ? { name: target, _dshReadVersion }
        : { name: target, data: { ...replacement, _dshReadVersion } }
      const mutateTarget = () => dispatchHttp(b, {
        url: '/api/worldinfo/' + action, body, headers: { 'x-dsh-tavern-session-id': 'audit' },
      })
      const syncPoint = a.next()
      const deletion = a.post('delete', { name: source }, {
        'x-dsh-rename-version': copy.body._dshReadVersion,
        ...(!renameFirst && { 'x-test-pause-before-dispatch': '1' }),
      })
      assert.equal(await Promise.race([syncPoint, deletion]), renameFirst ? 'before source unlink' : 'before request dispatch')

      if (renameFirst) {
        const blocked = await mutateTarget()
        assert.deepEqual(await post('export', { name: source }), book)
        a.resume()
        assert.equal((await deletion).status, 200)
        assert.equal(blocked.status, 409, 'the target must survive until the source is gone')
        await post('get', { name: source }, 404)
        assert.deepEqual(await post('export', { name: target }), book)
      }

      assert.equal((await mutateTarget()).status, 200)
      if (!renameFirst) {
        assert.deepEqual(await post('export', { name: source }), book)
        a.resume()
        const rejected = await deletion
        assert.equal(rejected.status, 409)
        assert.match(rejected.body.error, /另存的世界书已变化/)
        assert.deepEqual(await post('export', { name: source }), book)
      }
      if (action === 'delete') await post('get', { name: target }, 404)
      else assert.deepEqual(await post('export', { name: target }), replacement)
    })
  }
}

for (const successfulFirst of [false, true]) {
  test(`concurrent worldbook copy registrations fence bare deletion (${successfulFirst ? 'successful' : 'failed'} copy registers first)`, { timeout: 10_000 }, async t => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'st-worldinfo-copy-race-'))
    t.after(() => rm(dataRoot, { recursive: true, force: true }))
    const pathToFence = 'worldinfo-copy-fences/Source.json'
    const original = { entries: { 7: { uid: 7, content: 'source' } } }
    const occupied = { entries: { 8: { uid: 8, content: 'occupied' } } }

    function endpoint() {
      const storage = createStCompatStorage({ dataRoot })
      const arrived = Promise.withResolvers(), proceed = Promise.withResolvers()
      t.after(proceed.resolve)
      const beforeRegistration = async () => { arrived.resolve(); await proceed.promise }
      const gateway = createStCompatGateway({ dataRoot, storage: {
        ...storage,
        async updateJson(file, fallback, update, options) {
          return storage.updateJson(file, fallback, async (...values) => {
            if (file === pathToFence) await beforeRegistration()
            return update(...values)
          }, options)
        },
        async createJsonIfAbsent(file, value) {
          if (file === pathToFence) await beforeRegistration()
          return storage.createJsonIfAbsent(file, value)
        },
      } })
      const post = (...args) => postCompatWorldInfo(gateway, ...args)
      return { post, arrived: arrived.promise, proceed: proceed.resolve }
    }

    const failed = endpoint(), successful = endpoint(), restarted = endpoint()
    await failed.post('import', { name: 'Source', data: original })
    await failed.post('import', { name: 'Occupied', data: occupied })
    const failedRead = await failed.post('get', { name: 'Source' })
    const successfulRead = await successful.post('get', { name: 'Source' })
    const failure = failed.post('edit', { name: 'Occupied', data: failedRead }, 409)
    const success = successful.post('edit', { name: 'Moved', data: successfulRead })
    await Promise.race([Promise.all([failed.arrived, successful.arrived]), failure, success])
    const failedCopy = { ...failed, done: failure }, successfulCopy = { ...successful, done: success }
    const [first, second] = successfulFirst ? [successfulCopy, failedCopy] : [failedCopy, successfulCopy]
    const storage = createStCompatStorage({ dataRoot })
    first.proceed()
    await first.done
    const owner = await storage.readJson(pathToFence)
    assert.equal(typeof owner, 'string')
    second.proceed()
    await second.done
    assert.equal(await storage.readJson(pathToFence), owner, 'the first owner record is immutable')
    const receipt = await success
    await successful.post('delete', { name: 'Source' }, 409)
    await restarted.post('delete', { name: 'Source' }, 409)
    assert.deepEqual(await restarted.post('export', { name: 'Source' }), original)
    assert.deepEqual(await restarted.post('export', { name: 'Occupied' }), occupied)
    assert.deepEqual(await restarted.post('export', { name: 'Moved' }), original)
    await successful.post('delete', { name: 'Source' }, 200, { 'x-dsh-rename-version': receipt._dshReadVersion })
    await restarted.post('get', { name: 'Source' }, 404)
  })
}

test('a partial first worldbook owner record keeps the source until a matching rename receipt arrives', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'st-worldinfo-copy-interrupted-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const name = 'Source'
  const data = { entries: { 7: { uid: 7, content: 'source' } } }
  const gateway = createStCompatGateway({ dataRoot })
  const post = (...args) => postCompatWorldInfo(gateway, ...args)
  await post('import', { name, data })
  const storage = createStCompatStorage({ dataRoot })
  const area = 'worldinfo-copy-fences'
  await mkdir(storage.areaDir(area), { recursive: true })
  await writeFile(storage.resolveAreaPath(area, 'Source.json'), '"incomplete')

  const source = await post('get', { name })
  const copied = await post('edit', { name: 'Moved', data: source })
  await post('delete', { name }, 409)
  assert.deepEqual(await post('export', { name }), data)
  await post('delete', { name }, 200, { 'x-dsh-rename-version': copied._dshReadVersion })
  await post('get', { name }, 404)
  assert.deepEqual(await post('export', { name: 'Moved' }), data)
})

test('a native duplicate can save independently and exports the data without its receipt', async t => {
  const h = await persistenceFixture(t)
  const name = 'Source', target = 'Duplicate'
  const post = await browserPost(h.makeGateway(), name), cache = post.worldInfoCache
  const original = { entries: { 7: { uid: 7, content: 'source', metadata: { _dshReadVersion: 'user field' } } } }
  await post('worldinfo/import', { name, data: original })
  // A cold editor can pass the same object already cached under the source.
  const editor = await post('worldinfo/get', { name })
  cache.set(name, editor)
  const prior = cache.get(name), sourceReceipt = prior._dshReadVersion
  cache.set(target, editor)
  const unrelatedCache = post.createOtherCache()
  unrelatedCache.set(target, editor)
  const duplicate = await post.native({ save: true }, 'worldinfo/edit', { name: target, data: editor })
  assert.equal(cache.get(name)._dshReadVersion, sourceReceipt)
  assert.equal(editor._dshReadVersion, sourceReceipt)
  assert.equal(prior._dshReadVersion, sourceReceipt)
  let targetEditor = cache.get(target)
  assert.equal(targetEditor._dshReadVersion, duplicate._dshReadVersion)
  targetEditor.entries[7].content = 'edited duplicate'
  cache.set(target, targetEditor)
  await post.native({ save: true }, 'worldinfo/edit', { name: target, data: targetEditor })
  await post.native({ save: true }, 'worldinfo/edit', { name, data: prior })
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), original)
  targetEditor = cache.get(target)
  const downloaded = JSON.parse(await post.download(targetEditor, true))
  assert.equal(downloaded._dshReadVersion, undefined)
  assert.equal(downloaded.entries[7].metadata._dshReadVersion, 'user field')
  assert.equal(cache.get(target)._dshReadVersion, targetEditor._dshReadVersion)
  assert.deepEqual(downloaded, await h.connect()('worldinfo/export', { name: target }))
  editor.entries[7].content = 'shared by reference'
  assert.equal(unrelatedCache.get(target).entries[7].content, 'shared by reference')
  assert.equal(await post.download(targetEditor), JSON.stringify(targetEditor))
})

test('recreating the target with identical contents does not validate an old rename receipt', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  const disk = { entries: { 7: { uid: 7, content: 'original' } } }
  const original = structuredClone(disk)
  await a('worldinfo/edit', { name: 'Source', data: original })
  await a('worldinfo/edit', { name: 'Target', data: structuredClone(original) })
  await b('worldinfo/delete', { name: 'Target' })
  await b('worldinfo/edit', { name: 'Target', data: structuredClone(disk) })
  await a('worldinfo/delete', { name: 'Source' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Source' }), disk)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Target' }), disk)
})

test('an expired raw rename receipt preserves its source and permits a fresh explicit delete', async t => {
  const h = await persistenceFixture(t)
  const original = { entries: { 7: { uid: 7, content: 'only source' } } }
  await h.post('worldinfo/import', { name: 'Original', data: original })
  await h.post('worldinfo/import', { name: 'Unrelated', data: { entries: {} } })
  const old = await h.post('worldinfo/get', { name: 'Original' })
  for (let i = 0; i < 128; ++i) await h.post('worldinfo/get', { name: 'Original' })
  await h.post('worldinfo/edit', { name: 'Target', data: old }, 409)
  await h.post('worldinfo/delete', { name: 'Original' }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Original' }), original)
  await h.connect()('worldinfo/get', { name: 'Target' }, 404)
  await h.post('worldinfo/delete', { name: 'Unrelated' })
  const fresh = await h.post('worldinfo/get', { name: 'Original' })
  await h.post('worldinfo/edit', { name: 'Another Target', data: fresh })
  // A successful second writer cannot authorize the expired client's delete.
  await h.post('worldinfo/delete', { name: 'Original' }, 409)
  const explicit = await h.post('worldinfo/get', { name: 'Original' })
  await h.post('worldinfo/delete', { name: 'Original', _dshReadVersion: explicit._dshReadVersion })
  assert.deepEqual(await h.connect()('worldinfo/export', { name: 'Another Target' }), original)
  await h.connect()('worldinfo/get', { name: 'Original' }, 404)
})

test('a legacy token without a verifiable rename source requires a fresh explicit delete', async t => {
  const h = await persistenceFixture(t)
  const name = 'Original', original = { entries: { 7: { uid: 7, content: 'only source' } } }
  await h.post('worldinfo/import', { name, data: original })
  const stale = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: 'Target', data: { ...stale, _dshReadVersion: 'legacy-token' } }, 409)
  await h.post('worldinfo/delete', { name }, 409)
  await h.post('worldinfo/delete', { name, _dshReadVersion: stale._dshReadVersion }, 409)
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), original)
  const fresh = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/delete', { name, _dshReadVersion: fresh._dshReadVersion })
})

test('renaming a merged independent book retains concurrent fields across subsequent editor saves', async t => {
  const h = await persistenceFixture(t)
  const gateway = h.makeGateway(), a = await browserPost(gateway), b = await browserPost(gateway)
  await a('worldinfo/import', { name: 'Source', data: { entries: { 7: { uid: 7, content: 'old', comment: 'old' } } } })
  const aBook = await a('worldinfo/get', { name: 'Source' }), bBook = await b('worldinfo/get', { name: 'Source' })
  bBook.entries[7].comment = 'other window'
  await b('worldinfo/edit', { name: 'Source', data: bBook })
  aBook.entries[7].content = 'A'
  await a('worldinfo/edit', { name: 'Source', data: aBook })
  await a('worldinfo/edit', { name: 'Renamed', data: aBook })
  await a('worldinfo/delete', { name: 'Source' })
  aBook.entries[7].content = 'A2'
  await a('worldinfo/edit', { name: 'Renamed', data: aBook })
  assert.deepEqual((await h.post('worldinfo/export', { name: 'Renamed' })).entries[7], { uid: 7, content: 'A2', comment: 'other window' })
})

test('settings copies and native editors in the same window retain separate baselines', async t => {
  const h = await persistenceFixture(t)
  const post = await browserPost(h.makeGateway())
  await h.post('settings/save', { power_user: { size: 1, theme: 'old' }, extension_settings: { plugin: { n: 1, label: 'old' } } })
  const a = await post.readSettings(), b = structuredClone(a)
  a.power_user.size = a.extension_settings.plugin.n = 2
  await post('settings/save', a)
  b.power_user.theme = b.extension_settings.plugin.label = 'new'
  await post('settings/save', b)
  const merged = await post.readSettings()
  assert.deepEqual(merged.power_user, { size: 2, theme: 'new' })
  assert.deepEqual(merged.extension_settings, { plugin: { n: 2, label: 'new' } })
  const second = await post.readSettings()
  merged.extension_settings.plugin.n = 3
  second.extension_settings.plugin.n = 4
  await post('settings/save', { extension_settings: merged.extension_settings })
  await post('settings/save', { extension_settings: second.extension_settings }, 409)
  assert.equal((await h.extensionSettings.read()).plugin.n, 3)
})

test('a failed compat settings promotion rolls back only its own profile edits and permits retry and snapshot restore', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { power_user: { size: 1 }, extension_settings: { sample: 1 } })
  const snapshot = await h.post('settings/make-snapshot')
  const storage = createStCompatStorage({ dataRoot: h.directory })
  const file = path.join(storage.rootDir, 'settings.json'), backup = file + '.test-backup'
  let fail = true
  const gateway = createStCompatGateway({
    dataRoot: h.directory,
    tavernScriptHostAdapter: { ...h.adapter, saveExtensionSettings(session, desired, expected, options) {
      return h.adapter.saveExtensionSettings(session, desired, expected, { ...options, async commit() {
        if (fail) {
          await rename(file, backup)
          await mkdir(file)
        }
        await options.commit()
      } })
    } },
  })
  await h.adapter.saveExtensionSettings('audit', { concurrent: true }, {})
  const post = await browserPost(gateway)
  const data = await post.readSettings()
  data.power_user.size = data.extension_settings.sample = 2
  await post('settings/save', data, 500)
  await rm(file, { recursive: true })
  await rename(backup, file)
  assert.deepEqual((await post.readSettings()).power_user, { size: 1 })
  assert.deepEqual(await h.extensionSettings.read(), { sample: 1, concurrent: true })
  fail = false
  await post('settings/save', data)
  assert.deepEqual(await h.extensionSettings.read(), { sample: 2, concurrent: true })
  fail = true
  await post('settings/restore-snapshot', snapshot, 500)
  await rm(file, { recursive: true })
  await rename(backup, file)
  assert.deepEqual((await post.readSettings()).power_user, { size: 2 })
  assert.deepEqual(await h.extensionSettings.read(), { sample: 2, concurrent: true })
  fail = false
  await post('settings/restore-snapshot', snapshot)
  assert.deepEqual((await post.readSettings()).power_user, { size: 1 })
  assert.deepEqual(await h.extensionSettings.read(), { sample: 1, concurrent: true })
})

test('a later plugin save is ordered after failed compat promotion and retains its own write', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { power_user: { size: 1 }, extension_settings: { sample: 1 } })
  let later
  const gateway = createStCompatGateway({
    dataRoot: h.directory,
    tavernScriptHostAdapter: { ...h.adapter, saveExtensionSettings(session, desired, expected, options) {
      return h.adapter.saveExtensionSettings(session, desired, expected, { ...options, async commit() {
        assert.equal((await h.extensionSettings.read()).sample, 2)
        // Queue ordinary plugin writes while the HTTP operation owns the profile lock.
        later = h.adapter.saveExtensionSettings('audit', { sample: 3 }, { sample: 1 }).then(() =>
          h.adapter.saveExtensionSettings('audit', { sample: 2, later: true }, { sample: 3 }))
        later.catch(() => {})
        throw Object.assign(new Error('compat promotion failed'), { code: 'EIO' })
      } })
    } },
  })
  const post = await browserPost(gateway)
  const data = await post.readSettings()
  data.power_user.size = data.extension_settings.sample = 2
  await post('settings/save', data, 500)
  await later
  const reopened = JSON.parse((await h.connect()('settings/get')).settings)
  assert.deepEqual(reopened.power_user, { size: 1 })
  assert.deepEqual(reopened.extension_settings, { sample: 2, later: true })
})

test('settings acknowledge both writes when the compat promotion throws after publication', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { power_user: { size: 1 }, extension_settings: { sample: 1 } })
  const file = path.join(h.directory, 'st-compat', 'settings.json')
  const fault = failWorldbookPromotion(rename, file, 'after')
  const post = h.connect(createStCompatStorage({ dataRoot: h.directory, promoteFile: fault.promoteFile }))
  const settings = JSON.parse((await post('settings/get')).settings)
  settings.power_user.size = settings.extension_settings.sample = 2

  fault.arm()
  await post('settings/save', settings)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).power_user.size, 2)
  assert.equal(JSON.parse(await readFile(path.join(h.directory, 'tavern-extension-settings.json'), 'utf8')).sample, 2)
  const reopened = JSON.parse((await h.connect()('settings/get')).settings)
  assert.equal(reopened.power_user.size, 2)
  assert.equal(reopened.extension_settings.sample, 2)
})

test('an error after both settings writes never rolls back the profile alone', async t => {
  const h = await persistenceFixture(t)
  await h.post('settings/save', { power_user: { size: 1 }, extension_settings: { sample: 1 } })
  const gateway = createStCompatGateway({
    dataRoot: h.directory,
    tavernScriptHostAdapter: { ...h.adapter, saveExtensionSettings(session, desired, expected, options) {
      return h.adapter.saveExtensionSettings(session, desired, expected, {
        ...options,
        async commit() {
          await options.commit()
          throw Object.assign(new Error('observer failed after both stores were written'), { code: 'EIO' })
        },
      })
    } },
  })
  const post = await browserPost(gateway)
  const data = await post.readSettings()
  data.power_user.size = data.extension_settings.sample = 2
  await post('settings/save', data)
  const reopened = JSON.parse((await h.connect()('settings/get')).settings)
  assert.deepEqual(reopened.power_user, { size: 2 })
  assert.deepEqual(reopened.extension_settings, { sample: 2 })
  assert.deepEqual(JSON.parse(await readFile(path.join(h.directory, 'tavern-extension-settings.json'), 'utf8')), { sample: 2 })
})

test('a durable profile rename that throws is rolled back before returning and can be retried', async t => {
  const h = await persistenceFixture(t)
  let inject = false
  const profile = createProfileDataStore({ dataRoot: h.directory, async rename(from, to) {
    await rename(from, to)
    if (inject && path.basename(to) === 'tavern-extension-settings.json') {
      inject = false
      throw Object.assign(new Error('profile rename failed after publication'), { code: 'EIO' })
    }
  } })
  const host = createTavernScriptHostAdapter({
    extensionSettings: createTavernExtensionSettings(profile), hasScripts: async () => true,
    resolveChat: async () => h.chat, scriptDispatch: {}, readCard: h.readCard, worldBooks: h.library,
    writeChat: async () => assert.fail('settings save should not write the chat'),
  })
  const post = await browserPost(createStCompatGateway({ dataRoot: h.directory, tavernScriptHostAdapter: host }))
  const profileFile = path.join(h.directory, 'tavern-extension-settings.json')
  inject = true
  await post('settings/save', { extension_settings: { sample: 1 } }, 500)
  await assert.rejects(readFile(profileFile), { code: 'ENOENT' })
  await post('settings/save', { power_user: { size: 1 }, extension_settings: { sample: 1 } })
  const data = await post.readSettings()
  data.power_user.size = data.extension_settings.sample = 2
  inject = true
  await post('settings/save', data, 500)
  assert.deepEqual(JSON.parse(await readFile(profileFile, 'utf8')), { sample: 1 })
  assert.deepEqual((await post.readSettings()).power_user, { size: 1 })
  await post('settings/save', data)
  assert.deepEqual((await post.readSettings()).power_user, { size: 2 })
  assert.deepEqual(JSON.parse(await readFile(profileFile, 'utf8')), { sample: 2 })
})

test('a pinned chat write failure restores the library and retry saves both before reopen', async t => {
  let fail = 'before'
  const conflict = () => Object.assign(new Error('injected chat write error'), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
  const h = await persistenceFixture(t, true, {
    beforeChatWrite() { if (fail === 'before') throw conflict() },
    afterChatWrite() { if (fail === 'after') throw conflict() },
  })
  const original = await h.read()
  const edit = await h.get()
  edit.entries[7].content = 'new embedded entry'
  await h.edit(edit, 500)
  assert.deepEqual(await h.read(), original)
  assert.deepEqual(h.chat.cardDefinitionSnapshot.character_book, original)
  const fresh = await h.connect()('worldinfo/get', { name: h.name })
  assert.equal(fresh.entries[7].content, original.entries[0].content)
  fail = 'after'
  assert.equal((await h.edit(edit)).snapshotSynced, true)
  const pinned = await h.readChat()
  assert.equal(pinned.cardDefinitionSnapshot.character_book.entries[0].content, 'new embedded entry')
  assert.deepEqual(await h.read(), pinned.cardDefinitionSnapshot.character_book)
  assert.equal((await h.connect()('worldinfo/get', { name: h.name })).entries[7].content, 'new embedded entry')
})

test('an editor cannot update an independent book recreated under the same name', async t => {
  const h = await persistenceFixture(t)
  const name = 'Recreated'
  const original = { entries: { 1: { uid: 1, content: 'identical contents' } } }
  await h.post('worldinfo/import', { name, data: original })
  const oldEditor = await h.post('worldinfo/get', { name })

  const other = h.connect()
  await other('worldinfo/delete', { name })
  await other('worldinfo/import', { name, data: original })
  oldEditor.entries[1].content = 'stale change'
  await h.post('worldinfo/edit', { name, data: oldEditor }, 409)
  assert.deepEqual(await other('worldinfo/export', { name }), original)

  const freshEditor = await h.post('worldinfo/get', { name })
  freshEditor.entries[1].content = 'fresh change'
  await h.post('worldinfo/edit', { name, data: freshEditor })
  assert.equal((await other('worldinfo/export', { name })).entries[1].content, 'fresh change')
})

test('another gateway cannot leave an earlier bare rename deletion authorized', async t => {
  const h = await persistenceFixture(t)
  const name = 'Source'
  const original = { entries: { 1: { uid: 1, content: 'retain me' } } }
  await h.post('worldinfo/import', { name, data: original })
  const first = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: 'First copy', data: first })
  const other = h.connect()
  const second = await other('worldinfo/get', { name })
  await other('worldinfo/edit', { name: 'First copy', data: second }, 409)
  await h.post('worldinfo/delete', { name }, 409)
  await other('worldinfo/delete', { name }, 409)
  assert.deepEqual(await other('worldinfo/export', { name }), original)
  assert.deepEqual(await other('worldinfo/export', { name: 'First copy' }), original)
  const current = await other('worldinfo/get', { name })
  await other('worldinfo/delete', { name, _dshReadVersion: current._dshReadVersion })
})

test('a fresh Node process refuses a delayed delete after a failed copy', async t => {
  const h = await persistenceFixture(t)
  const name = 'Source'
  const original = { entries: { 1: { uid: 1, content: 'retain me' } } }
  await h.post('worldinfo/import', { name, data: original })
  await h.post('worldinfo/import', { name: 'Occupied', data: { entries: {} } })
  const editor = await h.post('worldinfo/get', { name })
  await h.post('worldinfo/edit', { name: 'Occupied', data: editor }, 409)

  const handlerUrl = new URL('../tavern-plugin/lib/st-compat/worldinfo-handler.js', import.meta.url).href
  const storageUrl = new URL('../tavern-plugin/lib/st-compat/storage.js', import.meta.url).href
  const program = `
    import { createWorldInfoHandler } from ${JSON.stringify(handlerUrl)}
    import { createStCompatStorage } from ${JSON.stringify(storageUrl)}
    const [dataRoot, name] = process.argv.slice(1)
    const handler = createWorldInfoHandler({ storage: createStCompatStorage({ dataRoot }) })
    let status
    const response = { writeHead(value) { status = value }, end() {} }
    try {
      await handler.handle({ method: 'POST', body: { name } }, response, '/api/worldinfo/delete', { sessionId: 'audit' })
    } catch (error) { status = error.status }
    console.log(status)
  `
  const replay = execFileSync(process.env.DSH_TEST_NODE_EXECUTABLE || 'node',
    ['--input-type=module', '-e', program, h.directory, name], { encoding: 'utf8' })
  assert.equal(replay.trim(), '409')
  assert.deepEqual(await h.connect()('worldinfo/export', { name }), original)
})

for (const phase of ['before', 'after']) {
  test(`an independent book returns a receipt only for its published write: ${phase} promotion`, async t => {
    const h = await persistenceFixture(t)
    const name = 'Test file'
    const original = { entries: { 1: { uid: 1, content: 'old', comment: 'original' } } }
    const file = path.join(h.directory, 'st-compat', 'worldinfo', name + '.json')
    const fault = failWorldbookPromotion(rename, file, phase)
    const post = h.connect(createStCompatStorage({ dataRoot: h.directory, promoteFile: fault.promoteFile }))
    await post('worldinfo/import', { name, data: original })
    const editor = await post('worldinfo/get', { name })
    editor.entries[1].content = 'first write'
    fault.arm()
    const failed = phase === 'before'
    const response = await post('worldinfo/edit', { name, data: editor }, failed ? 500 : 200)
    const committed = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(committed.entries[1].content, failed ? 'old' : 'first write')
    if (failed) assert.equal(response._dshReadVersion, undefined)
    const token = failed ? editor._dshReadVersion : response._dshReadVersion
    assert.ok(token)
    editor._dshReadVersion = token
    editor.entries[1].comment = 'retried from the correct version'
    await post('worldinfo/edit', { name, data: editor })
    assert.deepEqual(await h.connect()('worldinfo/export', { name }), {
      entries: { 1: { uid: 1, content: 'first write', comment: 'retried from the correct version' } },
    })
  })
}

test('independent worldbook edits merge under the file lock and overlapping changes conflict', async t => {
  const h = await persistenceFixture(t)
  const name = 'Independent'
  await h.post('worldinfo/import', { name, data: { entries: { 7: { uid: 7, content: 'old', comment: 'old' } } } })
  const a = await h.post('worldinfo/get', { name }), b = await h.post('worldinfo/get', { name })
  const conflict = await h.post('worldinfo/get', { name })
  a.entries[7].content = 'A'
  b.entries[7].comment = 'B'
  conflict.entries[7].content = 'conflicting'
  await Promise.all([h.post('worldinfo/edit', { name, data: a }), h.post('worldinfo/edit', { name, data: b })])
  await h.post('worldinfo/edit', { name, data: conflict }, 409)
  assert.deepEqual((await h.connect()('worldinfo/export', { name })).entries[7], { uid: 7, content: 'A', comment: 'B' })
})
