import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import vm from 'node:vm'

import { createStCompatStorage, resolveSafePath, sanitizeFilename } from '../tavern-plugin/lib/st-compat/storage.js'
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

  const updateCard = async (cardPath, patch, _rev, rawOperations, options = {}) => {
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
    if (options && options.lockHeld === true) return await apply()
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

test('worldinfo: list, get, edit with immediate persistence & snapshot sync, import, export, delete', async () => {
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
    assert.equal(editRes.res.getJson().snapshotSynced, true)
    assert.equal(chats.get('session-1')._storageRevision, revBefore + 1)
    assert.equal(chats.get('session-1').cardDefinitionSnapshot.character_book.entries[0].content, 'Updated lore!')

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

    // 6. Verify saveWorldBook optimistic-lock contract (loadTavernWorldInfo -> saveTavernWorldInfo)
    const indexSrc = await readFile(new URL('../tavern-plugin/lib/index.js', import.meta.url), 'utf8')
    assert.match(indexSrc, /saveWorldBook:\s*async[\s\S]*loadTavernWorldInfo[\s\S]*saveTavernWorldInfo[\s\S]*worldInfo:\s*data[\s\S]*expectedWorldInfo/)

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
