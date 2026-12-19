import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'

import { createCardEditor } from '../tavern-plugin/lib/domain/card-editor.js'
import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createCardWorkspaceReader } from '../tavern-plugin/lib/domain/card-workspace-reader.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { cardContentDigest, createPlayCardSnapshots } from '../tavern-plugin/lib/domain/play-card-snapshots.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { createCardStorage } from '../tavern-plugin/lib/card-storage.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createStCompatGateway } from '../tavern-plugin/lib/st-compat/http-gateway.js'
import { helperHostHarness } from './fixtures/helper-host-harness.mjs'

const CARD_PATH = 'cards/lock.json'
const CARD_FILE = 'resources/' + CARD_PATH
const SESSION_ID = 'session-card-lock'
const CHAT_ID = 'chat-card-lock'
const CARD_AVATAR = 'Lock Test.png'
const KEEP_PACK = '11111111-1111-4111-8111-111111111111'

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function deadline(promise, milliseconds, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), milliseconds) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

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
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status
    for (const [key, value] of Object.entries(headers)) res.headers[key.toLowerCase()] = value
  }
  res.getText = () => Buffer.concat(chunks).toString('utf8')
  res.getJson = () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return res
}

function createGatewayFetch(gateway) {
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url || String(input))
    const method = (init.method || 'GET').toUpperCase()
    const headers = {}
    const rawHeaders = init.headers || {}
    if (typeof rawHeaders.forEach === 'function') rawHeaders.forEach((value, key) => { headers[key.toLowerCase()] = value })
    else for (const [key, value] of Object.entries(rawHeaders)) headers[key.toLowerCase()] = value
    let body = Buffer.alloc(0)
    if (init.body !== undefined && init.body !== null) body = Buffer.isBuffer(init.body) ? init.body : Buffer.from(String(init.body), 'utf8')
    const req = Readable.from(body.length ? [body] : [])
    req.method = method
    req.url = url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url
    req.headers = headers
    const res = createMockResponse()
    const handled = await gateway.handleRequest(req, res)
    if (!handled) {
      return {
        ok: false,
        status: 404,
        text: async () => 'Not Found',
        json: async () => ({ error: 'Not Found' }),
        clone() { return this },
      }
    }
    const text = res.getText()
    const response = () => ({
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      headers: res.headers,
      text: async () => text,
      json: async () => JSON.parse(text),
      clone: () => response(),
    })
    return response()
  }
}

async function createFixture(t, { persistChat = false, nativeFormat } = {}) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-card-lock-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const profileData = createProfileDataStore({ dataRoot })
  const fileResources = createFileResourceStore({ dataRoot })
  await fileResources.ensure()
  const preparation = createCardPreparation({ id: () => 'card-lock', now: () => 1000 })
  const workspace = preparation.create({
    kind: 'import',
    payload: {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'Lock Test',
        description: 'before',
        personality: 'steady',
        scenario: 'test',
        first_mes: 'hello',
        mes_example: '',
        creator: 'Original creator',
        character_version: 'v1',
        tags: ['original'],
        extensions: {
          keep: 'yes',
          dsh_tavern: { schemaVersion: 1, assetBindings: { boundPackIds: [KEEP_PACK] }, protected: true },
          regex_scripts: [{ id: 'rx', scriptName: 'Rx', findRegex: 'a', replaceString: 'b' }],
        },
      },
    },
  })
  workspace.meta.id = 'card-lock'
  await fileResources.writeWorking(CARD_PATH, JSON.stringify(workspace, null, 2))
  const cardStorage = createCardStorage({ dataRoot, profileData })
  const revisions = new Map()
  const hooks = {}
  let updateCard
  updateCard = createCardEditor({
    readCardWorkspace: cardPath => cardStorage.readWorkspace(cardPath),
    cardPreparation: preparation,
    fileResources,
    bumpCardProjectionRevision: async cardPath => {
      revisions.set(cardPath, (revisions.get(cardPath) || 0) + 1)
      await hooks.afterWrite?.(cardPath)
    },
    syncCardName: async () => {},
    cardRevision: async cardPath => revisions.get(cardPath) || 0,
    withCardLock: async (cardId, edit) => {
      await hooks.beforeCardLock?.(cardId)
      return await cardStorage.withCardLock(cardId, edit)
    },
    cardAssetWorkspaceRevision: () => 'asset-v1',
  })

  const initial = await cardStorage.readWorkspace(CARD_PATH)
  const { readCard, readChatCard } = createCardWorkspaceReader({ fileResources, cardStorage, cardPreparation: preparation })
  const definition = await readCard(CARD_PATH)
  const snapshots = createPlayCardSnapshots({
    readCard: readChatCard, readLatestCard: readCard, worldBooks: { bound: async () => null },
    planner: createContextPlanner({ prompt: () => 'guidelines' }),
  })
  const chats = new Map([[SESSION_ID, {
    id: CHAT_ID,
    sessionId: SESSION_ID,
    title: 'Card Lock',
    cardPath: CARD_PATH,
    cardName: 'Lock Test',
    _storageRevision: 1,
    cardDefinitionSnapshot: definition,
    cardContentDigest: cardContentDigest(definition),
    messages: [],
  }]])
  if (persistChat) await profileData.writeJson('test-chat.json', chats.get(SESSION_ID))
  const openNative = () => {
    const store = createChatJournalStore({ dataRoot, newConversations: true, conversationFormat: nativeFormat, keepOpenMs: 0 })
    t.after(() => store.closeAll())
    return createChatPersistence({ store })
  }
  const native = nativeFormat === undefined ? null : openNative()
  if (native) await native.write({ ...chats.get(SESSION_ID), _storageRevision: undefined, mode: 'story' })
  const writers = native && createChatWrites({
    persistence: native,
    isDeleted: () => false,
    candidatesChanged() {},
    syncSummary: () => hooks.afterPatch?.(),
    publish() {},
    syncTemplates() {},
    queueCompaction() {},
  })
  function patchChat(chatId, expectedRevision, changes) {
    for (const chat of chats.values()) {
      if (chat.id !== chatId) continue
      assert.equal(chat._storageRevision, expectedRevision)
      for (const change of changes) {
        let target = chat
        for (let index = 0; index < change.path.length - 1; index += 1) target = target[change.path[index]]
        if (change.op === 'set') target[change.path.at(-1)] = structuredClone(change.value)
        else if (change.op === 'delete') delete target[change.path.at(-1)]
      }
      chat._storageRevision += 1
      return { id: chat.id, _storageRevision: chat._storageRevision }
    }
    return null
  }
  const gateway = createStCompatGateway({
    dataRoot,
    listCards: async () => [{ path: CARD_PATH, name: 'Lock Test', createdAt: 1, updatedAt: 2 }],
    readCardWorkspace: async cardPath => await cardStorage.readWorkspace(cardPath).catch(() => undefined),
    presentCardText: async cardPath => {
      await hooks.beforeFullCardDoc?.(cardPath)
      const card = await cardStorage.readWorkspace(cardPath).catch(() => undefined)
      return card ? { document: structuredClone(card.raw) } : null
    },
    updateCard,
    withCardLock: cardStorage.withCardLock,
    chatForSession: async sessionId => {
      await hooks.beforeChatRead?.()
      if (native) return await native.read(CHAT_ID)
      return persistChat ? profileData.readJson('test-chat.json') : chats.get(sessionId) || null
    },
    readCardDefinition: readCard,
    rebuildCardPrefix: snapshots.rebuildPrefix,
    async patchChat(...args) {
      if (hooks.loseRace) return null
      await hooks.beforePatch?.(...args)
      if (writers) return await writers.patch(...args)
      const saved = patchChat(...args)
      if (persistChat && saved) await profileData.writeJson('test-chat.json', chats.get(SESSION_ID))
      await hooks.afterPatch?.()
      return saved
    },
    listSessions: async () => Array.from(chats.values()).map(chat => ({
      id: chat.id,
      sessionId: chat.sessionId,
      cardPath: chat.cardPath,
      cardName: chat.cardName,
      messageCount: chat.messages.length,
    })),
  })
  const fetch = createGatewayFetch(gateway)
  const readRaw = async () => JSON.parse(await readFile(path.join(dataRoot, CARD_FILE), 'utf8')).raw
  const replaceRaw = async (mutate) => {
    const current = JSON.parse(await readFile(path.join(dataRoot, CARD_FILE), 'utf8'))
    await mutate(current)
    await fileResources.writeWorking(CARD_PATH, JSON.stringify(current, null, 2))
  }
  const merge = async body => {
    const response = await fetch('/api/characters/merge-attributes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-DSH-Tavern-Session-Id': SESSION_ID },
      body: JSON.stringify({ avatar: CARD_AVATAR, ...body }),
    })
    return { response, body: await response.json() }
  }
  return {
    dataRoot, profileData, fileResources, cardStorage, preparation, updateCard, revisions, hooks,
    chats, gateway, fetch, readRaw, replaceRaw, merge, readCard, readChatCard, snapshots, native, openNative,
    openHelper(record) {
      const card = structuredClone(initial.raw.data)
      const run = helperHostHarness({
        sessionId: SESSION_ID,
        chatId: CHAT_ID,
        playerName: 'Tester',
        characterName: 'Lock Test',
        character: { name: 'Lock Test', path: CARD_PATH, avatar: CARD_AVATAR, description: card.description, data: card },
        messages: [],
      }, {
        fetch: async (url, init = {}) => {
          record?.push({ url: String(url), init })
          return await fetch(url, init)
        },
      })
      return run
    },
  }
}

test('compatible card save first releases ordinary edits without reentering the card lock', async t => {
  const fixture = await createFixture(t)
  const gate = deferred()
  const entered = deferred()
  let armed = true
  fixture.hooks.beforeFullCardDoc = async () => {
    if (!armed) return
    armed = false
    entered.resolve()
    await gate.promise
  }

  const compatible = fixture.merge({ data: { extensions: { fromCompatible: { enabled: true } } } })
  await deadline(entered.promise, 1000, 'compatible save enters critical section')
  const ordinary = fixture.updateCard(CARD_PATH, { description: 'ordinary body' })
  const ordinaryOutcome = ordinary.then(value => ({ value }), error => ({ error }))
  await sleep(25)
  const early = await Promise.race([ordinaryOutcome, sleep(0).then(() => null)])
  assert.equal(early, null, 'ordinary edit must wait behind the transaction, not fail with LOCK_REENTRY: '
    + (early?.error?.stack || early?.error?.message || ''))
  gate.resolve()

  const [{ response, body }, edit] = await deadline(Promise.all([compatible, ordinary]), 2000, 'both card edits complete')
  assert.equal(response.status, 200, JSON.stringify(body))
  assert.equal(body.ok, true)
  assert.equal(edit.changed, true)
  const raw = await fixture.readRaw()
  assert.equal(raw.data.description, 'ordinary body')
  assert.deepEqual(raw.data.extensions.fromCompatible, { enabled: true })
  assert.deepEqual(raw.data.extensions.dsh_tavern, {
    schemaVersion: 1,
    assetBindings: { boundPackIds: [KEEP_PACK] },
    protected: true,
  })
})

test('ordinary card edit first and compatible save serialize in path-then-card lock order', async t => {
  const fixture = await createFixture(t)
  const gate = deferred()
  const entered = deferred()
  let armed = true
  fixture.hooks.afterWrite = async () => {
    if (!armed) return
    armed = false
    entered.resolve()
    await gate.promise
  }

  const ordinary = fixture.updateCard(CARD_PATH, { description: 'ordinary first' })
  await deadline(entered.promise, 1000, 'ordinary edit enters critical section')
  let compatibleSettled = false
  const compatible = fixture.merge({ data: { extensions: { afterOrdinary: true } } })
  compatible.then(() => { compatibleSettled = true }, () => { compatibleSettled = true })
  await sleep(25)
  assert.equal(compatibleSettled, false, 'compatible save must wait for the path queue and owner lock')
  gate.resolve()

  const [edit, { response, body }] = await deadline(Promise.all([ordinary, compatible]), 2000, 'both ordered edits complete')
  assert.equal(edit.changed, true)
  assert.equal(response.status, 200, JSON.stringify(body))
  const raw = await fixture.readRaw()
  assert.equal(raw.data.description, 'ordinary first')
  assert.equal(raw.data.extensions.afterOrdinary, true)
})

test('repeated concurrent ordinary and compatible card saves never LOCK_REENTRY and keep all changes', async t => {
  const fixture = await createFixture(t)
  const edits = []
  for (let index = 0; index < 6; index += 1) {
    edits.push(fixture.updateCard(CARD_PATH, { description: `description-${index}` }))
    edits.push(fixture.merge({ data: { extensions: { [`compat_${index}`]: index } } }))
  }
  const results = await deadline(Promise.all(edits), 5000, 'concurrent card edits')
  const responses = results.filter(value => value && value.response)
  assert.equal(responses.length, 6)
  for (const { response, body } of responses) {
    assert.equal(response.status, 200, JSON.stringify(body))
    assert.equal(body.ok, true)
  }
  const raw = await fixture.readRaw()
  assert.match(raw.data.description, /^description-[0-5]$/)
  for (let index = 0; index < 6; index += 1) assert.equal(raw.data.extensions[`compat_${index}`], index)
  assert.equal(raw.data.extensions.keep, 'yes')
})

test('card lock failures release the path queue and stale identities are rejected after waiting', async t => {
  await t.test('failed edit releases both the card lock and path queue', async t => {
    const fixture = await createFixture(t)
    await assert.rejects(fixture.updateCard(CARD_PATH, { tags: 'not-an-array' }))
    const next = await fixture.updateCard(CARD_PATH, { description: 'after failure' })
    assert.equal(next.changed, true)
    assert.equal((await fixture.readRaw()).data.description, 'after failure')
  })

  await t.test('revision conflict is preserved and the next edit still runs', async t => {
    const fixture = await createFixture(t)
    const revision = fixture.revisions.get(CARD_PATH) || 0
    await fixture.updateCard(CARD_PATH, { description: 'revision one' }, undefined, undefined, { expectedRevision: revision })
    await assert.rejects(
      fixture.updateCard(CARD_PATH, { description: 'stale revision' }, undefined, undefined, { expectedRevision: revision }),
      error => error.code === 'REVISION_CONFLICT',
    )
    await fixture.updateCard(CARD_PATH, { description: 'revision two' })
    assert.equal((await fixture.readRaw()).data.description, 'revision two')
  })

  await t.test('a card replaced while an edit waits is not overwritten', async t => {
    const fixture = await createFixture(t)
    const hold = deferred()
    const held = deferred()
    const blocker = fixture.cardStorage.withCardLock('card-lock', async () => {
      held.resolve()
      await hold.promise
    })
    await deadline(held.promise, 1000, 'blocking card lock acquired')
    const waiting = deferred()
    let armed = true
    fixture.hooks.beforeCardLock = async () => {
      if (!armed) return
      armed = false
      waiting.resolve()
    }
    const edit = fixture.updateCard(CARD_PATH, { description: 'must not stick' })
    await deadline(waiting.promise, 1000, 'edit waits for card lock')
    await fixture.replaceRaw(current => {
      current.meta.id = 'card-replacement'
      current.raw.data.description = 'replacement'
    })
    hold.resolve()
    await blocker
    await assert.rejects(edit, error => error.code === 'CARD_CHANGED')
    const raw = await fixture.readRaw()
    assert.equal(raw.data.description, 'replacement')
  })

  await t.test('a card deleted while an edit waits is rejected without recreating it', async t => {
    const fixture = await createFixture(t)
    const hold = deferred()
    const held = deferred()
    const blocker = fixture.cardStorage.withCardLock('card-lock', async () => {
      held.resolve()
      await hold.promise
    })
    await deadline(held.promise, 1000, 'blocking card lock acquired')
    const waiting = deferred()
    let armed = true
    fixture.hooks.beforeCardLock = async () => {
      if (!armed) return
      armed = false
      waiting.resolve()
    }
    const edit = fixture.updateCard(CARD_PATH, { description: 'must not resurrect' })
    await deadline(waiting.promise, 1000, 'edit waits for card lock')
    await unlink(path.join(fixture.dataRoot, CARD_FILE))
    hold.resolve()
    await blocker
    await assert.rejects(edit, error => error.code === 'CARD_CHANGED')
    await assert.rejects(readFile(path.join(fixture.dataRoot, CARD_FILE)), error => error.code === 'ENOENT')
  })
})

test('extension field saves send only changed extension values and preserve a concurrent body edit', async t => {
  const fixture = await createFixture(t)
  const requests = []
  const run = fixture.openHelper(requests)
  const ctx = run.window.SillyTavern.getContext()
  const character = ctx.characters[0]
  assert.equal(character.data.description, 'before')

  const pending = ctx.writeExtensionField(0, 'rubySettings', { enabled: true })
  const { response, body } = await fixture.merge({ data: { description: 'ordinary body edit' } })
  assert.equal(response.status, 200, JSON.stringify(body))
  assert.equal(await pending, true)

  const raw = await fixture.readRaw()
  assert.equal(raw.data.description, 'ordinary body edit')
  assert.deepEqual(raw.data.extensions.rubySettings, { enabled: true })
  const mergeCalls = requests.filter(call => call.url.includes('/api/characters/merge-attributes'))
  assert.equal(mergeCalls.length, 1)
  const payload = JSON.parse(mergeCalls[0].init.body)
  assert.deepEqual(Object.keys(payload.data), ['extensions'])
  assert.deepEqual(payload.data.extensions, { rubySettings: { enabled: true } })
  assert.equal(Object.hasOwn(payload, 'description'), false)
  assert.equal(Object.hasOwn(payload, 'name'), false)
  assert.equal(character.data.description, 'before', 'the cached view is not replaced by the save acknowledgement')
})

test('debounced extension writes coalesce fields and keep recursive merge, array replacement and deletion semantics', async t => {
  const fixture = await createFixture(t)
  const requests = []
  const run = fixture.openHelper(requests)
  const ctx = run.window.SillyTavern.getContext()

  await ctx.writeExtensionFieldBulk(0, { nested: { a: 1, keep: true }, list: [1, 2, 3], doomed: 'remove me' })
  assert.equal(requests.length, 1)
  const first = ctx.writeExtensionFieldBulk(0, { coalescedA: 'a', nested: { a: 2, added: 3 } })
  const second = ctx.writeExtensionFieldBulk(0, {
    coalescedB: 'b',
    list: [9],
    doomed: '__@@UNSET@@__',
    safe: 'kept',
  })
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(requests.length, 2, 'rapid extension writes share one debounced request')
  const payload = JSON.parse(requests[1].init.body)
  assert.deepEqual(Object.keys(payload.data), ['extensions'])
  assert.deepEqual(payload.data.extensions, {
    coalescedA: 'a',
    coalescedB: 'b',
    nested: { a: 2, added: 3 },
    list: [9],
    doomed: '__@@UNSET@@__',
    safe: 'kept',
  })
  const raw = await fixture.readRaw()
  assert.deepEqual(raw.data.extensions.nested, { a: 2, keep: true, added: 3 })
  assert.deepEqual(raw.data.extensions.list, [9])
  assert.equal(Object.hasOwn(raw.data.extensions, 'doomed'), false)
  assert.equal(raw.data.extensions.safe, 'kept')

  const evil = JSON.parse('{"__proto__":{"polluted":true},"constructor":"bad","safe":"still safe"}')
  await ctx.writeExtensionFieldBulk(0, evil)
  assert.equal(({}).polluted, undefined)
  assert.equal(Object.hasOwn((await fixture.readRaw()).data.extensions, 'constructor'), false)

  ctx.characters[0].data.description = 'full save still works'
  assert.equal(await ctx.saveCharacter(), true)
  assert.equal((await fixture.readRaw()).data.description, 'full save still works')
})

test('compatible card edits use the play definition and retain independently changed saves', async t => {
  const fixture = await createFixture(t)
  const chat = fixture.chats.get(SESSION_ID)
  const first = await fixture.merge({ data: { extensions: { demo: 'B' } } })
  assert.equal(first.body.snapshotSynced, true)
  assert.deepEqual(await fixture.readChatCard(chat), await fixture.readCard(CARD_PATH))
  assert.equal(chat.cardDefinitionSnapshot.extensions.demo, 'B')
  assert.equal(chat.cardContentDigest, cardContentDigest(chat.cardDefinitionSnapshot))

  chat.cardDefinitionSnapshot.extensions.demo = 'local'
  const fork = await fixture.merge({ data: { extensions: { demo: 'C' } } })
  assert.equal(fork.body.snapshotDiverged, true)
  assert.equal(fork.body.snapshotSynced, false)
  assert.equal((await fixture.readChatCard(chat)).extensions.demo, 'local')
  assert.equal((await fixture.readCard(CARD_PATH)).extensions.demo, 'C')
})

test('compatible card edits commit the play prefix with the definition and invalidate prepared recall', async t => {
  const f = await createFixture(t)
  const chat = f.chats.get(SESSION_ID)
  chat.mode = 'story'
  await f.snapshots.prepare(chat)
  chat.cardContextRevision = 4
  chat.preparedWorldBookContext = 'old recall'
  assert.match(f.snapshots.settled(chat), /before/)
  const result = await f.merge({ data: { description: 'new description' } })
  assert.equal(result.body.snapshotSynced, true)
  assert.equal(chat._storageRevision, 2)
  assert.equal(chat.cardContextRevision, 5)
  assert.equal(chat.preparedWorldBookContext, '')
  assert.match(await f.snapshots.ensure(chat), /new description/)
  assert.doesNotMatch(f.snapshots.settled(chat), /before/)
  assert.equal((await f.snapshots.currentStatus(chat)).available, false)
  f.hooks.loseRace = true
  const original = structuredClone(chat)
  await f.merge({ data: { description: 'concurrent' } })
  assert.deepEqual(chat, original)
})

test('a lost chat revision race never reports a fabricated snapshot revision', async t => {
  const fixture = await createFixture(t)
  fixture.hooks.loseRace = true
  const { body } = await fixture.merge({ data: { description: 'updated' } })
  assert.equal(body.snapshotSynced, false)
  assert.equal(body.storageRevision, undefined)
  assert.equal(fixture.chats.get(SESSION_ID).cardDefinitionSnapshot.description, 'before')
  assert.equal((await fixture.readRaw()).data.description, 'updated')
})

test('a rejected chat write restores the card before the next library edit can proceed', async t => {
  const f = await createFixture(t, { persistChat: true })
  const entered = deferred(), resume = deferred()
  t.after(resume.resolve)
  f.hooks.beforePatch = async () => {
    entered.resolve()
    await resume.promise
    throw Object.assign(new Error('chat storage refused the snapshot'), { code: 'EIO' })
  }
  const save = f.merge({ data: { description: 'transient description' } })
  await deadline(entered.promise, 1000, 'first write reached the chat writer')
  assert.equal((await f.readRaw()).data.description, 'transient description')
  assert.equal((await f.profileData.readJson('test-chat.json')).cardDefinitionSnapshot.description, 'before')
  const later = f.updateCard(CARD_PATH, { scenario: 'ordinary concurrent edit' })
  resume.resolve()
  const rejected = await deadline(save, 1000, 'failed card save')
  assert.equal(rejected.response.status, 500)
  await deadline(later, 1000, 'ordinary card edit follows compensation')
  const card = await f.readRaw()
  assert.equal(card.data.description, 'before')
  assert.equal(card.data.scenario, 'ordinary concurrent edit')
  assert.equal((await f.profileData.readJson('test-chat.json')).cardDefinitionSnapshot.description, 'before')
})

test('card compensation reports a conflict and preserves a newer on-disk edit', async t => {
  const f = await createFixture(t, { persistChat: true })
  f.hooks.beforePatch = async () => {
    await f.replaceRaw(workspace => { workspace.raw.data.scenario = 'written by another store' })
    throw Object.assign(new Error('chat storage refused the snapshot'), { code: 'EIO' })
  }
  const failed = await f.merge({ data: { description: 'first store committed' } })
  assert.equal(failed.response.status, 500)
  assert.equal(failed.body.code, 'CROSS_STORAGE_COMPENSATION_FAILED')
  assert.equal((await f.readRaw()).data.scenario, 'written by another store')
  assert.equal((await f.readRaw()).data.description, 'first store committed')
  assert.equal((await f.profileData.readJson('test-chat.json')).cardDefinitionSnapshot.description, 'before')
})

test('a failed card projection after the first write restores the previous workspace', async t => {
  const f = await createFixture(t, { persistChat: true })
  const original = await readFile(path.join(f.dataRoot, CARD_FILE), 'utf8')
  f.hooks.afterWrite = () => {
    f.hooks.afterWrite = undefined
    throw new Error('projection failed after the card was written')
  }
  const failed = await f.merge({ data: { description: 'first store committed' } })
  assert.equal(failed.response.status, 500)
  assert.equal(await readFile(path.join(f.dataRoot, CARD_FILE), 'utf8'), original)
  assert.equal((await f.profileData.readJson('test-chat.json')).cardDefinitionSnapshot.description, 'before')
  const retry = await f.merge({ data: { description: 'retry committed' } })
  assert.equal(retry.response.status, 200)
  assert.equal(retry.body.snapshotSynced, true)
})

test('a chat read failure after writing the library compensates before a retry', async t => {
  const f = await createFixture(t, { nativeFormat: 3 })
  const original = await f.native.read(CHAT_ID)
  const originalCard = await readFile(path.join(f.dataRoot, CARD_FILE))
  let reachedWriter = 0
  f.hooks.afterWrite = () => {
    f.hooks.afterWrite = undefined
    f.hooks.beforeChatRead = async () => {
      f.hooks.beforeChatRead = undefined
      assert.equal((await f.readRaw()).data.description, 'first edit')
      throw Object.assign(new Error('session read failed before CAS'), { code: 'EIO' })
    }
  }
  f.hooks.beforePatch = () => { reachedWriter++ }
  const failed = await f.merge({ data: { description: 'first edit' } })
  assert.equal(failed.response.status, 500, JSON.stringify(failed.body))
  assert.equal(failed.body.code, 'EIO')
  assert.equal(reachedWriter, 0)
  assert.deepEqual(await readFile(path.join(f.dataRoot, CARD_FILE)), originalCard)
  const reopened = f.openNative()
  assert.deepEqual(await reopened.read(CHAT_ID), original)

  const retried = await f.merge({ data: { description: 'retried edit' } })
  assert.equal(retried.response.status, 200)
  assert.equal(retried.body.snapshotSynced, true)
  assert.equal(retried.body.storageRevision, original._storageRevision + 1)
  assert.equal(reachedWriter, 1)
  assert.deepEqual((await reopened.read(CHAT_ID)).cardDefinitionSnapshot, await f.readCard(CARD_PATH))
  assert.equal((await f.readRaw()).data.description, 'retried edit')
})

test('later revision restoring old snapshot fields does not trigger card compensation', async t => {
  const f = await createFixture(t, { nativeFormat: 3 })
  const original = await f.native.read(CHAT_ID)
  let snapshotFields
  f.hooks.beforePatch = (_id, _revision, changes) => { snapshotFields = changes.map(change => change.path[0]) }
  f.hooks.afterPatch = async () => {
    await f.openNative().update(CHAT_ID, current => {
      for (const field of snapshotFields) {
        if (Object.hasOwn(original, field)) current[field] = original[field]
        else delete current[field]
      }
      return { ...current, title: 'independent chat edit' }
    })
    throw new Error('summary failed after chat CAS and independent edit')
  }
  const result = await f.merge({ data: { description: 'already committed' } })
  const reopened = f.openNative()
  const originalRevision = await reopened.readRevision(CHAT_ID, original._storageRevision)
  const committed = await reopened.readRevision(CHAT_ID, original._storageRevision + 1)
  const latest = await reopened.read(CHAT_ID)
  assert.equal(originalRevision.cardDefinitionSnapshot.description, 'before')
  assert.equal(committed.cardDefinitionSnapshot.description, 'already committed')
  assert.equal(latest._storageRevision, original._storageRevision + 2)
  assert.equal(latest.title, 'independent chat edit')
  assert.deepEqual(latest.cardDefinitionSnapshot, original.cardDefinitionSnapshot)
  assert.equal(result.response.status, 500)
  assert.equal(result.body.code, 'CARD_SNAPSHOT_COMMIT_UNCONFIRMED')
  assert.equal((await f.readRaw()).data.description, 'already committed')
})

test('an embedded ST save rolls back a lost chat CAS before releasing the card editor lock', async t => {
  const f = await createFixture(t)
  const chat = f.chats.get(SESSION_ID)
  const initialBook = { name: 'Locked book', entries: [{ id: 7, keys: ['old'], content: 'old', enabled: true }] }
  await f.updateCard(CARD_PATH, { character_book: initialBook })
  chat.cardDefinitionSnapshot = await f.readCard(CARD_PATH)
  chat.cardContentDigest = cardContentDigest(chat.cardDefinitionSnapshot)
  const before = structuredClone(chat.cardDefinitionSnapshot.character_book)
  const worldBooks = createWorldBookLibrary({
    normalizePath: value => value,
    resources: { bindingForCard: async () => ({ kind: 'default' }) },
    cards: {
      read: f.readCard,
      metadata: value => f.fileResources.metadata(value),
      update: (value, patch, expectedFileRevision) => f.updateCard(value, patch, undefined, undefined, { expectedFileRevision }),
      withExclusiveEdit: (value, work) => f.updateCard.withExclusiveEdit(value, (_workspace, save) =>
        work((patch, expectedFileRevision) => save(patch, undefined, undefined, { expectedFileRevision }))),
    },
    removeStandalone: async () => {},
  })
  const reachedCAS = deferred(), allowCAS = deferred()
  let rejectCAS = true
  const host = createTavernScriptHostAdapter({
    worldBooks, hasScripts: async () => true, scriptDispatch: {},
    resolveChat: async () => structuredClone(chat), readCard: f.readChatCard,
    writeChat: async () => assert.fail('revisioned chats must use the CAS'),
    async patchChat(id, revision, changes) {
      assert.equal(id, CHAT_ID)
      assert.equal(revision, chat._storageRevision)
      if (rejectCAS) {
        reachedCAS.resolve()
        await allowCAS.promise
        return null
      }
      for (const { path, value } of changes) chat[path[0]] = structuredClone(value)
      chat._storageRevision += 1
      return { _storageRevision: chat._storageRevision }
    },
  })
  const fetch = createGatewayFetch(createStCompatGateway({ dataRoot: f.dataRoot, tavernScriptHostAdapter: host }))
  const post = (action, body) => fetch('/api/worldinfo/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Tavern-Session-Id': SESSION_ID },
    body: JSON.stringify({ name: 'Locked book', ...body }),
  })
  const initial = await post('get')
  assert.equal(initial.status, 200, await initial.text())
  const data = await initial.json()
  data.entries[7].content = 'new lore'
  f.hooks.afterWrite = () => {
    f.hooks.afterWrite = undefined
    throw Object.assign(new Error('card projection failed after file write'), { code: 'EIO' })
  }
  const failed = await deadline(post('edit', { data }), 1000, 'written library rolls back after projection failure')
  assert.equal(failed.status, 500, await failed.text())
  assert.deepEqual((await f.readCard(CARD_PATH)).character_book, before)
  assert.deepEqual(chat.cardDefinitionSnapshot.character_book, before)
  const restored = await post('get')
  assert.equal((await restored.json()).entries[7].content, 'old')
  const writing = post('edit', { data })
  await deadline(reachedCAS.promise, 1000, 'worldbook reaches chat compare-and-swap')
  const ordinary = f.updateCard(CARD_PATH, { description: 'external card change' })
  allowCAS.resolve()
  assert.equal((await deadline(writing, 1000, 'worldbook rollback')).status, 409)
  await deadline(ordinary, 1000, 'ordinary card writer follows rollback')
  assert.deepEqual((await f.readCard(CARD_PATH)).character_book, before)
  assert.deepEqual(chat.cardDefinitionSnapshot.character_book, before)
  rejectCAS = false
  const retried = await post('edit', { data })
  assert.equal(retried.status, 200, await retried.text())
  assert.equal((await retried.json()).storageRevision, 2)
  const library = await f.readCard(CARD_PATH)
  assert.equal(library.description, 'external card change')
  assert.equal(chat.cardDefinitionSnapshot.description, 'before')
  assert.equal(library.character_book.entries[0].content, 'new lore')
  assert.deepEqual(chat.cardDefinitionSnapshot.character_book, library.character_book)
})

test('a character save acknowledges the actual snapshot revision after the chat writer throws post-commit', async t => {
  const f = await createFixture(t, { persistChat: true })
  const chat = f.chats.get(SESSION_ID)
  chat.mode = 'story'
  await f.snapshots.prepare(chat)
  await f.profileData.writeJson('test-chat.json', chat)
  f.hooks.afterPatch = () => {
    f.hooks.afterPatch = undefined
    throw Object.assign(new Error('summary failed after chat CAS'), { code: 'EIO' })
  }
  const result = await f.merge({ data: { description: 'committed description' } })
  assert.equal(result.response.status, 200)
  assert.equal(result.body.snapshotSynced, true)
  assert.equal(result.body.storageRevision, 2)
  const reopened = JSON.parse(await readFile(path.join(f.dataRoot, 'test-chat.json'), 'utf8'))
  const library = await f.readCard(CARD_PATH)
  assert.deepEqual(reopened.cardDefinitionSnapshot, library)
  assert.match(reopened.cardContextSnapshot, /committed description/)
  assert.equal(reopened._storageRevision, result.body.storageRevision)
  const next = await f.merge({ data: { description: 'later description' } })
  assert.equal(next.response.status, 200)
  assert.equal(next.body.storageRevision, 3)
})

test('a failed snapshot readback leaves the card intact when the chat commit could have succeeded', async t => {
  const f = await createFixture(t, { persistChat: true })
  f.hooks.afterPatch = () => {
    f.hooks.beforeChatRead = () => { throw new Error('chat readback unavailable') }
    throw new Error('observer failed after chat commit')
  }
  const result = await f.merge({ data: { description: 'both stores accepted the update' } })
  assert.equal(result.response.status, 500)
  assert.equal(result.body.code, 'CARD_SNAPSHOT_COMMIT_UNCONFIRMED')
  assert.equal((await f.readRaw()).data.description, 'both stores accepted the update')
  assert.equal((await f.profileData.readJson('test-chat.json')).cardDefinitionSnapshot.description, 'both stores accepted the update')
})
