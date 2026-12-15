import assert from 'node:assert/strict'
import test from 'node:test'
import { channel } from 'node:diagnostics_channel'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatReads } from '../tavern-plugin/lib/domain/chat-reads.js'
import { createContextHost } from '../tavern-plugin/lib/domain/context-host.js'
import { createPhoneRelayHost, RELAY_CAPABILITY } from '../tavern-plugin/mods/phone/relay-host.js'
import { relayRequestOf } from '../tavern-plugin/mods/phone/summary-relay.js'
import { createPhoneExtension } from '../tavern-plugin/mods/phone/host/extension.js'
import { createStageExtensions } from '../tavern-plugin/packages/dsh-tavern-stage/lib/stage-extensions.js'

function createFakeService() {
  const listeners = new Map()
  const capabilities = new Map()
  const sections = []
  return {
    listeners,
    capabilities,
    sections,
    readCapability(spec) {
      capabilities.set(spec.name, spec)
      return { revoke() { capabilities.delete(spec.name) } }
    },
    on(event, fn) {
      const list = listeners.get(event) || []
      list.push(fn)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) || []
        const idx = current.indexOf(fn)
        if (idx >= 0) current.splice(idx, 1)
      }
    },
    turnSection(spec) {
      sections.push(spec)
      return () => {
        const idx = sections.indexOf(spec)
        if (idx >= 0) sections.splice(idx, 1)
      }
    },
    async emit(event, payload) {
      for (const fn of [...(listeners.get(event) || [])]) await fn(payload)
    },
  }
}

test('phone relay uses header-only reads when mod or summaryRelay is off and avoids whole chat materialization', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'phone-relay-header-'))
  const chatId = 'chat-relay-1'
  const sessionId = 'session-relay-1'

  const seed = createChatJournalStore({ dataRoot, newConversations: true })
  await seed.update(chatId, () => ({
    id: chatId,
    _storageRevision: 1,
    mode: 'story',
    cardPath: 'cards/example.png',
    sessionId,
    backgroundConfigVersion: 1,
    conversationFeaturesVersion: 1,
    timeline: { schemaVersion: 1, branchId: 'branch-1', revision: 7, operations: {}, participants: {}, checkpoints: [] },
    messages: Array.from({ length: 64 }, (_, i) => ({
      role: 'assistant',
      messageUid: `m-${i}`,
      turn: i + 1,
      text: `story round ${i + 1}`,
    })),
  }))
  await seed.closeAll()

  let materializeCount = 0
  const onRead = event => { if (event?.name === 'chat.materialize') materializeCount += 1 }
  channel('dsh.chat.read').subscribe(onRead)

  const store = createChatJournalStore({ dataRoot, keepOpenMs: 30000 })
  t.after(async () => {
    channel('dsh.chat.read').unsubscribe(onRead)
    await store.closeAll()
    await rm(dataRoot, { recursive: true, force: true })
  })

  let wholeReads = 0
  const headerCalls = []
  const chatForSession = async id => {
    assert.equal(id, sessionId)
    wholeReads += 1
    return store.read(chatId)
  }
  const reads = createChatReads({
    links: async () => ({ [sessionId]: chatId }),
    persistence: store,
    whole: chatForSession,
  })
  const chatHeaderForSession = async (id, fields) => {
    headerCalls.push({ id, fields })
    return reads.header(id, fields)
  }

  let modEnabled = false
  let summaryRelay = 'off'
  let readModCardCalls = 0
  let modConfigCalls = 0
  let afterBackgroundCalls = 0
  let bindCalls = []

  const providers = []
  const contextHost = {
    estimate: () => 10,
    registerSharedProvider(provider) {
      providers.push(provider)
      return () => {
        const idx = providers.indexOf(provider)
        if (idx >= 0) providers.splice(idx, 1)
      }
    },
    async prepareSharedContext(input) {
      const results = []
      for (const provider of providers) results.push(await provider.prepare(input))
      return results.filter(Boolean)
    },
    async afterBackground() { afterBackgroundCalls += 1 },
    sharedAnchor: () => ({ turn: 64 }),
    async runSharedTask({ instruction }) {
      const request = relayRequestOf(instruction)
      const entries = []
      if (request.summarize) {
        for (let turn = request.summarize.fromTurn; turn <= request.summarize.toTurn; turn++) {
          entries.push({ sourceId: 'story', turn, participants: [], text: `summary-${turn}` })
          entries.push({ sourceId: 'phone', turn, participants: [], text: '无通话' })
        }
      }
      return { output: JSON.stringify({ entries, volume: null }), usage: { inputTokens: 10, outputTokens: 5 }, measurement: { shared: true } }
    },
    async bind(input) { bindCalls.push(input); return { release() {} } },
    async callBackground() { return { output: '{}', usage: {} } },
  }

  const service = createFakeService()
  const profileData = {
    async readJson(path) {
      if (path === `phone-calls/${chatId}.json`) {
        return {
          threads: {
            alice: {
              calls: [{ id: 'call-1', anchor: { turn: 2 }, lines: [{ role: 'contact', text: '喂，听得到吗' }] }],
            },
          },
        }
      }
      return null
    },
    async updateJson(_path, transform) { return transform(null) },
  }

  const relay = createPhoneRelayHost({
    library: {},
    estimate: contextHost.estimate,
    chatForSession,
    chatHeaderForSession,
    profileData,
    managedModManagement: { enabled: async ({ modId, cardPath }) => { assert.equal(modId, 'dsh.phone'); assert.equal(cardPath, 'cards/example.png'); return modEnabled } },
    readModCard: async cardPath => { readModCardCalls += 1; return { path: cardPath } },
    modConfigHost: { values: async () => { modConfigCalls += 1; return { summaryRelay } } },
    contextHost,
    service,
  })
  t.after(() => relay.dispose())

  // 1. Phone mod disabled: neither reply-committed nor prepareSharedContext reads whole chat or mod config.
  await service.emit('reply-committed', { gameId: sessionId })
  const disabledPrepared = await contextHost.prepareSharedContext({ sessionId, requestAnchor: { chatId }, persistent: true })
  assert.deepEqual(disabledPrepared, [])
  assert.equal(await relay.active(sessionId), null)
  assert.equal(wholeReads, 0)
  assert.equal(materializeCount, 0)
  assert.equal(readModCardCalls, 0)
  assert.equal(modConfigCalls, 0)
  assert.ok(headerCalls.length >= 3)
  assert.ok(headerCalls.every(call => call.id === sessionId && call.fields.includes('cardPath')))

  // 2. Phone mod enabled, summaryRelay off: still never reads whole chat or materializes messages.
  modEnabled = true
  summaryRelay = 'off'
  await service.emit('reply-committed', { gameId: sessionId })
  const offPrepared = await contextHost.prepareSharedContext({ sessionId, requestAnchor: { chatId }, persistent: true })
  assert.deepEqual(offPrepared, [])
  assert.equal(await relay.active(sessionId), null)
  assert.equal(wholeReads, 0)
  assert.equal(materializeCount, 0)
  assert.ok(readModCardCalls > 0)
  assert.ok(modConfigCalls > 0)

  // 3. Phone mod enabled, summaryRelay on:
  //    - prepareSharedContext, capability.readRaw and bindCall stay header-only;
  //    - reply-committed reads whole chat only once for entry.refresh() (not twice for chat.id).
  summaryRelay = 'on'
  const onPrepared = await contextHost.prepareSharedContext({ sessionId, requestAnchor: { chatId }, persistent: true })
  assert.equal(onPrepared.length, 1)
  assert.equal(onPrepared[0].name, RELAY_CAPABILITY)
  assert.equal(wholeReads, 0)
  assert.equal(materializeCount, 0)

  const capability = service.capabilities.get(RELAY_CAPABILITY)
  const phoneSource = capability.sources.find(row => row.name === 'phone')
  const rawPhone = await phoneSource.readRaw({ sessionId, args: { turn: 2 }, scope: { contact: 'alice' } })
  assert.match(rawPhone, /喂，听得到吗/)
  assert.equal(wholeReads, 0)
  assert.equal(materializeCount, 0)

  await relay.bindCall({ sessionId, anchor: { turn: 2, para: 1 }, contactId: 'alice' })
  assert.equal(bindCalls.length, 1)
  assert.deepEqual(bindCalls[0].anchor, { branchId: 'branch-1', turn: 2, textVersion: '7', para: 1 })
  assert.equal(wholeReads, 0)
  assert.equal(materializeCount, 0)

  // active() reads whole chat once for entry.refresh() (not twice for chat.id).
  const activeEntry = await relay.active(sessionId)
  assert.ok(activeEntry)
  assert.equal(wholeReads, 1)

  // reply-committed runs afterBackground + active + committed() when enabled.
  wholeReads = 0
  await service.emit('reply-committed', { gameId: sessionId })
  assert.equal(afterBackgroundCalls, 1)
  assert.ok(wholeReads >= 1)

  // 4. Switching summaryRelay back to off mid-session disables the active entry without whole chat reads.
  summaryRelay = 'off'
  wholeReads = 0
  await service.emit('reply-committed', { gameId: sessionId })
  assert.equal(await relay.active(sessionId), null)
  assert.equal(wholeReads, 0)
})

test('phone relay falls back to chatForSession when chatHeaderForSession is omitted', async t => {
  let wholeReads = 0
  const service = createFakeService()
  const contextHost = createContextHost({})
  const relay = createPhoneRelayHost({
    library: {},
    estimate: () => 0,
    chatForSession: async sessionId => {
      wholeReads += 1
      return { id: 'chat-legacy', sessionId, cardPath: 'cards/legacy.json', messages: [] }
    },
    profileData: { readJson: async () => null, updateJson: async () => null },
    managedModManagement: { enabled: async () => true },
    readModCard: async () => ({}),
    modConfigHost: { values: async () => ({ summaryRelay: 'off' }) },
    contextHost,
    service,
  })
  t.after(() => relay.dispose())

  await service.emit('reply-committed', { gameId: 'legacy-session' })
  assert.equal(wholeReads, 1)
})

test('createPhoneExtension forwards chatHeaderForSession to relay host', async t => {
  const cleanups = []
  const service = createFakeService()
  const contextHost = createContextHost({})
  let wholeReads = 0
  let headerReads = 0

  const extensions = createStageExtensions()
  extensions.register('dsh.phone', createPhoneExtension)
  extensions.start({
    ctx: {
      effect: install => cleanups.push(install()),
      get: name => name === 'tavernContextHost' ? contextHost : name === 'tavern' ? service : undefined,
    },
  })
  t.after(() => {
    extensions.dispose()
    for (const cleanup of cleanups.reverse()) cleanup?.()
  })

  extensions.bind({ register: () => () => {} }, {
    managedModManagement: { enabled: async () => true },
    readModCard: async () => ({}),
    modConfigHost: { values: async () => ({ summaryRelay: 'off' }) },
    readStageChat: { view: async () => null },
    chatForSession: async () => { wholeReads += 1; throw new Error('must not read whole chat when relay is off') },
    chatHeaderForSession: async (sessionId, fields) => {
      headerReads += 1
      assert.deepEqual(fields, ['cardPath'])
      return { id: 'chat-ext', sessionId, cardPath: 'cards/ext.json' }
    },
    profileData: { readJson: async () => null, updateJson: async () => null },
    pluginApi: { builtinPromptSection: () => {} },
    speechRecognition: { readiness: async () => ({ available: false }) },
    hostLibrary: {},
  })

  await service.emit('reply-committed', { gameId: 'ext-session' })
  await contextHost.prepareSharedContext({ sessionId: 'ext-session', requestAnchor: { chatId: 'chat-ext' }, persistent: true })
  assert.equal(wholeReads, 0)
  assert.equal(headerReads, 2)
})
