import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { buildGameSave, readGameSave } from '../tavern-plugin/lib/domain/game-save.js'
import { isPreviewHost } from '../tavern-plugin/lib/domain/host-compatibility.js'
import { createSaveTransferLoaders } from '../tavern-plugin/lib/domain/save-transfer-loaders.js'
import {
  buildTransferManifest,
  packTransferBundle,
  readTransferBundle,
  transferItem,
} from '../tavern-plugin/lib/domain/transfer-bundle.js'
import { createTransferChats } from '../tavern-plugin/lib/domain/transfer-chats.js'
import { createTransferImport } from '../tavern-plugin/lib/domain/transfer-import.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TAVERN_PATCH_PATH = path.join(ROOT, 'tavern-plugin', 'cordis.patch.yml')

// Event types recognized by DSH 0.2/0.3 hosts (notably excludes 0.4.0's `environment/change`).
const LEGACY_023_ALLOWED_EVENT_TYPES = new Set([
  'agent/inbox/spliced',
  'session/header',
  'session/title',
  'session/end-seed',
  'system/message',
  'request/header',
  'request/context',
  'turn/start',
  'turn/end',
  'step/start',
  'step/end',
  'user/message',
  'assistant/message',
  'assistant/attempt',
  'tool/result',
  'compaction/start',
  'compaction/end',
  'llm/retry',
])

function makeLegacy03Events(title = '雪夜重逢') {
  const t0 = 1735000000000
  return [
    { seq: 0, time: t0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, time: t0 + 1, type: 'step/start', data: { turn: 1, step: 1 } },
    {
      seq: 2,
      time: t0 + 2,
      type: 'system/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        message: {
          id: 'sys-03',
          role: 'system',
          content: [{ type: 'text', text: '你是叙事主持人。' }],
          source: { kind: 'system-prompt', sections: [] },
        },
      },
    },
    {
      seq: 3,
      time: t0 + 3,
      type: 'user/message',
      surfaceOp: 'append',
      data: {
        id: 'u-03-1',
        role: 'user',
        content: [{ type: 'text', text: '推开书店木门。' }],
        source: { kind: 'human' },
      },
    },
    {
      seq: 4,
      time: t0 + 4,
      type: 'request/header',
      data: {
        header: { config: { provider: 'deepseek-official', model: 'deepseek-chat' } },
        reason: 'initial',
      },
    },
    {
      seq: 5,
      time: t0 + 5,
      type: 'assistant/message',
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        stream: [],
        message: {
          id: 'a-03-1',
          role: 'assistant',
          content: [{ type: 'text', text: '铃铛轻响，暖黄灯光映在旧书架上。' }],
          source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-chat' },
        },
      },
    },
    { seq: 6, time: t0 + 6, type: 'step/end', data: { turn: 1, step: 1 } },
    { seq: 7, time: t0 + 7, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 8, time: t0 + 8, type: 'session/title', data: { title, source: { kind: 'user' }, messageSeqs: [] } },
  ]
}

function createTransferImportHarness({ loaders, publishedChats, dataRoot }) {
  const transferChats = createTransferChats({
    listSessions: async () => [...publishedChats.values()],
    readChat: async id => publishedChats.get(id),
    exportSave: (sessionId, opts) => loaders.exportGameSave(sessionId, opts),
    importSave: (args, opts) => loaders.importGameSave(args, opts),
    updateChat: async (chatId, mutator) => {
      const current = publishedChats.get(chatId)
      if (!current) return
      const next = mutator(structuredClone(current))
      publishedChats.set(chatId, next)
      return next
    },
    fileResources: { list: async () => [], readText: async () => undefined },
  })
  const importer = createTransferImport({
    fileResources: { list: async () => [], readText: async () => undefined },
    worldBooks: { catalog: async () => ({ standalone: [] }), import: async () => ({}) },
    presetLibrary: { catalog: async () => ({ presets: [] }) },
    promptDocuments: { import: () => ({}) },
    regexManager: { read: async () => ({ global: [] }), importGlobal: async () => ({ imported: 0 }) },
    readTavernSettings: async () => ({ promptSets: { sets: [] } }),
    updateTavernSettings: async () => {},
    importCard: async () => ({ path: path.join(dataRoot, 'resources', 'cards', 'imported.json') }),
    importPreset: async () => ({}),
    backup: async () => '',
    chats: transferChats,
  })
  return { transferChats, importer }
}

function packChatsTransferBundle({ name, chats }) {
  const files = new Map()
  const items = chats.map((item, idx) => {
    const entry = `parts/chats/${idx + 1}-${item.fileName}`
    files.set(entry, item.content)
    return transferItem({ key: item.key, title: item.title, entry, content: item.content })
  })
  const manifest = buildTransferManifest({
    name,
    source: { tavern: '3.7.0', platform: process.platform },
    parts: [{ kind: 'chats', label: '对话存档', items }],
  })
  return packTransferBundle({ manifest, files })
}

function createMockHostRuntime({ mode, dataRoot, version }) {
  const persistedSessions = new Map()
  const publishedChats = new Map()
  const workspaceSessions = new Set()
  const createdVia = []
  const closeCounts = new Map()
  let uidCounter = 0

  const sessionPersistence = {
    async open(sessionId) {
      const rec = persistedSessions.get(sessionId)
      if (!rec) throw new Error(`missing session: ${sessionId}`)
      return {
        header: structuredClone(rec.header),
        inheritedEventCount: rec.events.length,
        async read(offset = 0) {
          return { events: structuredClone(rec.events.slice(offset)) }
        },
        async close() {},
      }
    },
    locate: ({ id }) => ({ path: path.join(dataRoot, 'sessions', id, 'session.jsonl') }),
  }

  const sessionData = mode === '0.4' ? {
    async create(sessionId, meta, options) {
      createdVia.push('sessionData.create')
      const events = structuredClone(options.seed || [])
      persistedSessions.set(sessionId, { header: { id: sessionId, ...meta }, events })
      closeCounts.set(sessionId, 0)
      return {
        header: { id: sessionId, ...meta },
        seed: events,
        inheritedEventCount: options.inheritedEventCount,
        async close() {
          closeCounts.set(sessionId, (closeCounts.get(sessionId) || 0) + 1)
        },
      }
    },
  } : undefined

  const agents = {
    ...(mode === '0.4' ? {
      async createFromData(data) {
        createdVia.push('agents.createFromData')
        return {
          agent: { session: { id: data.header.id, events: data.seed } },
          async dispose() { await data.close() },
        }
      },
    } : {}),
    async create(input) {
      createdVia.push('agents.create')
      if (mode === '0.2/0.3') {
        for (const event of input.seed || []) {
          assert.notEqual(
            event?.type,
            'environment/change',
            '0.2/0.3 host must never receive 0.4-only environment/change events',
          )
          assert.ok(
            LEGACY_023_ALLOWED_EVENT_TYPES.has(event?.type),
            `0.2/0.3 host rejected unknown event type: ${event?.type}`,
          )
        }
      }
      persistedSessions.set(input.sessionId, {
        header: { id: input.sessionId, ...(input.meta || {}) },
        events: structuredClone(input.seed || []),
      })
      return {
        agent: { session: { id: input.sessionId, events: input.seed || [] } },
        async dispose() {},
      }
    },
  }

  const workspace = {
    id: `ws-${mode}`,
    async attachSession(id) { workspaceSessions.add(id) },
    async detachSession(id) { workspaceSessions.delete(id) },
  }
  const services = new Map([
    ['agents', agents],
    ['sessionData', sessionData],
    ['sessionPersistence', sessionPersistence],
    ['workspaceRegistry', {
      resolveByPath: async () => workspace,
      resolveBySession: id => (workspaceSessions.has(id) ? workspace : undefined),
    }],
    ['attachments', { saveImage: async () => 'att-1', saveFile: async () => 'att-2' }],
  ])

  const loaders = createSaveTransferLoaders({
    ctx: { get: name => services.get(name) },
    dataRoot,
    tavernVersion: '3.7.0',
    hostCompatibility: { version: version || (mode === '0.4' ? '0.4.0-alpha.1' : '0.3.0-rc.4') },
    uid: prefix => `${prefix}-${mode.replace(/[^a-z0-9]/gi, '')}-${++uidCounter}`,
    agentRegistry: new Map(),
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }) },
    sessionStore: { get: () => undefined, flush: async () => {} },
    settlementJobs: { pending: () => false },
    chatPersistence: { readWorldSnapshot: async () => null },
    readChat: async id => publishedChats.get(id),
    readChatRevision: async () => undefined,
    chatForSession: async sessionId => [...publishedChats.values()].find(c => c.sessionId === sessionId),
    worldBooks: { bound: async () => null },
    presetLibrary: { snapshotDocuments: { hydrate: async s => s } },
    gameFootprint: { readSceneFiles: async () => [] },
    profileData: { writeBytes: async () => {} },
    fileResources: {
      list: async () => [],
      readText: async () => undefined,
      importCard: async () => 'cards/imported.json',
    },
    cardPreparation: { create: () => ({}), present: () => ({ name: 'A' }) },
    cardArchives: {},
    readCard: async () => ({ name: 'A' }),
    deleteCard: async () => {},
    runtimePresets: { fullSnapshot: async () => null },
    sceneWorldbookArchive: { importForSave: async () => {}, forgetChat: async () => {}, exportSaveDigests: async () => [] },
    rawWriteChat: async state => ({ ...state, _storageRevision: 1 }),
    conversationRegistry: {
      publish: async saved => { publishedChats.set(saved.id, saved) },
      remove: async id => { publishedChats.delete(id) },
    },
    adoptConversationConfiguration: chat => chat,
    tavernPresetSetup: preset => () => preset,
    getPluginApi: () => ({
      exportGame: async () => ({ data: {}, media: { items: [] }, attachments: [] }),
      importGame: async () => {},
    }),
  })

  return {
    loaders,
    persistedSessions,
    publishedChats,
    workspaceSessions,
    createdVia,
    closeCounts,
    ...createTransferImportHarness({ loaders, publishedChats, dataRoot }),
  }
}

for (const previewVersion of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']) {
  test(`cross-version .dshtransfer portable roundtrip (${previewVersion}): 0.3 export -> 0.4 sessionData.create/createFromData -> 0.4 export (no environment/change) -> strict 0.2/0.3 import`, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-xver-portable-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const root04 = path.join(root, 'host-04')
    const root03 = path.join(root, 'host-03')
    await mkdir(path.join(root04, 'resources'), { recursive: true })
    await mkdir(path.join(root03, 'resources'), { recursive: true })

    // 1. Build a 0.3-style .dshtransfer archive (0.3 header + events without environment/change).
    const legacyEvents = makeLegacy03Events('旧站台重逢')
    const save03Bytes = buildGameSave({
      chat: {
        id: 'chat-03-orig',
        sessionId: 'session-03-orig',
        mode: 'story',
        title: '旧站台重逢',
        cardPath: 'cards/station.json',
        cardName: '站台旅人',
        cardDefinitionSnapshot: { name: '站台旅人' },
        messages: [
          { role: 'user', text: '推开书店木门。' },
          { role: 'assistant', turn: 1, text: '铃铛轻响，暖黄灯光映在旧书架上。' },
        ],
      },
      revisions: [],
      session: {
        header: { id: 'session-03-orig', agentPreset: 'tavern' },
        inheritedEventCount: 0,
        events: legacyEvents,
      },
      plugins: { data: {}, media: {}, attachments: [] },
      tavernVersion: '3.7.0',
      exportedAt: Date.now(),
    })
    const transfer03Bytes = packChatsTransferBundle({
      name: '0.3-to-0.4-backup',
      chats: [{ key: 'chat-03-orig', title: '旧站台重逢', fileName: 'station.dshsave', content: save03Bytes }],
    })

    // 2. Import 0.3 .dshtransfer into 0.4 host -> must use sessionData.create + agents.createFromData.
    const host04 = createMockHostRuntime({ mode: '0.4', dataRoot: root04, version: previewVersion })
    const bundle03 = readTransferBundle(transfer03Bytes)
    assert.deepEqual(bundle03.issues, [])
    const preview04 = await host04.importer.preview(bundle03.manifest, bundle03.files)
    assert.equal(preview04.canApply, true)
    const apply04 = await host04.importer.apply({ manifest: bundle03.manifest, files: bundle03.files })
    assert.equal(apply04.results[0].added, 1)
    assert.deepEqual(apply04.results[0].failed, [])
    assert.deepEqual(host04.createdVia, ['sessionData.create', 'agents.createFromData'])

    const imported04ChatId = apply04.results[0].chatIds[0]
    const imported04Chat = host04.publishedChats.get(imported04ChatId)
    assert.ok(imported04Chat)
    assert.equal(imported04Chat.title, '旧站台重逢（导入）')
    assert.equal(host04.closeCounts.get(imported04Chat.sessionId), 1)
    assert.equal(host04.workspaceSessions.has(imported04Chat.sessionId), true)
    const persisted04 = host04.persistedSessions.get(imported04Chat.sessionId)
    assert.equal(persisted04.events.length, legacyEvents.length)
    assert.equal(persisted04.events.some(e => e.type === 'environment/change'), false)

    // 3. Export from 0.4 host (with session-environment disabled -> no environment/change events) to .dshtransfer.
    const collected04 = await host04.transferChats.collect([imported04ChatId])
    assert.equal(collected04.length, 1)
    const exportedSave04 = readGameSave(collected04[0].content, { tavernVersion: '3.7.0' })
    assert.equal(
      exportedSave04.session.events.some(e => e.type === 'environment/change'),
      false,
      '0.4 export with session-environment disabled must not emit environment/change events',
    )
    const transfer04Bytes = packChatsTransferBundle({
      name: '0.4-to-0.3-backup',
      chats: collected04,
    })

    // 4. Import 0.4 .dshtransfer into strict 0.2/0.3 host (no sessionData/createFromData, rejects environment/change).
    const host03 = createMockHostRuntime({ mode: '0.2/0.3', dataRoot: root03 })
    const bundle04 = readTransferBundle(transfer04Bytes)
    assert.deepEqual(bundle04.issues, [])
    const apply03 = await host03.importer.apply({ manifest: bundle04.manifest, files: bundle04.files })
    assert.equal(apply03.results[0].added, 1)
    assert.deepEqual(apply03.results[0].failed, [])
    assert.deepEqual(host03.createdVia, ['agents.create'])

    const imported03Chat = host03.publishedChats.get(apply03.results[0].chatIds[0])
    assert.ok(imported03Chat)
    assert.equal(imported03Chat.messages.length, 2)
    assert.equal(imported03Chat.messages[1].text, '铃铛轻响，暖黄灯光映在旧书架上。')
    const persisted03 = host03.persistedSessions.get(imported03Chat.sessionId)
    assert.equal(persisted03.events.length, legacyEvents.length)
  })
}

const native = { skip: !process.env.DSH_BOOT_MODULE, timeout: 45000 }
const nativeVersion = process.env.DSH_BOOT_MODULE
  ? createRequire(process.env.DSH_BOOT_MODULE)('@deepseek-ai/dsh-app-boot/package.json').version
  : ''

test('real DSH web presets keep Tavern as default with or without preset-cordis', native, async t => {
  const host = createRequire(process.env.DSH_BOOT_MODULE)
  const { composeEntries, loadOverlayPatches } = await import(pathToFileURL(process.env.DSH_BOOT_MODULE).href)
  let webDir
  try { webDir = path.dirname(host.resolve('@deepseek-ai/dsh-web-app/cordis.patch.yml')) }
  catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') return t.skip('host lacks the web bundle')
    throw error
  }
  const webPatches = host(path.join(webDir, 'package.json')).dsh.bundle.patch
  const layers = [
    host.resolve('@deepseek-ai/dsh-base/cordis.patch.yml'),
    ...[webPatches].flat().map(file => path.join(webDir, file)),
    TAVERN_PATCH_PATH,
  ].map(file => loadOverlayPatches('dsh-tavern-test', file))
  const rows = composeEntries(layers)
  assert.equal(rows.find(row => row.id === 'agent-preset-registry').config.default, 'tavern')
  for (const id of ['tavern', 'tavern-background']) {
    const row = rows.find(row => row.id === 'preset-' + id)
    assert.equal(row.config.id, id)
    assert.notEqual(row.disabled, true)
  }
  for (const row of rows.filter(row => ['preset-ptc', 'preset-cordis'].includes(row.id))) {
    assert.equal(row.disabled, true, row.id)
  }
})

test('real DSH 0.4: dsh-app-boot loadOverlayPatches + composeEntries verifies cordis.patch.yml defaults, user overrides, auxiliary-model slot runtime, and 0.2/0.3 skip warnings', { ...native, skip: !isPreviewHost(nativeVersion) }, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const bootRequire = createRequire(process.env.DSH_BOOT_MODULE)
  const { boot, composeEntries, loadOverlayPatches } = await import(bootUrl.href)
  const basePatchPath = bootRequire.resolve('@deepseek-ai/dsh-base/cordis.patch.yml')
  const auxSlotUrl = pathToFileURL(bootRequire.resolve('@deepseek-ai/dsh-auxiliary-model/slot')).href
  const auxIndexUrl = pathToFileURL(bootRequire.resolve('@deepseek-ai/dsh-auxiliary-model')).href
  const { Config: AuxSlotConfig } = await import(auxSlotUrl)

  const basePatches = loadOverlayPatches('dsh-tavern-test', basePatchPath)
  const tavernPatches = loadOverlayPatches('dsh-tavern-test', TAVERN_PATCH_PATH)

  // 1. Real 0.4.0 base + Tavern bundle patch: session-environment disabled, auxiliary-model-session-title -> primary.
  const warnings04 = []
  const composed04 = composeEntries([basePatches, tavernPatches], msg => warnings04.push(msg))
  const envRow = composed04.find(row => row.id === 'session-environment')
  assert.ok(envRow, '0.4.0 dsh-base must declare session-environment')
  assert.equal(envRow.disabled, true, 'tavern-plugin/cordis.patch.yml must disable session-environment on 0.4.0')

  const titleSlotRow = composed04.find(row => row.id === 'auxiliary-model-session-title')
  assert.ok(titleSlotRow, '0.4.0 dsh-base must declare auxiliary-model-session-title')
  assert.deepEqual(titleSlotRow.config, { model: 'primary' })
  // Validate composed config against real @deepseek-ai/dsh-auxiliary-model/slot Schema.
  assert.doesNotThrow(() => new AuxSlotConfig(titleSlotRow.config))
  assert.equal(
    warnings04.some(w => w.includes('session-environment') || w.includes('auxiliary-model-session-title')),
    false,
    `unexpected 0.4.0 composition warnings for new rows: ${warnings04.join('; ')}`,
  )

  // 2. User profile cordis.patch.yml layer applied after Tavern bundle takes precedence.
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-cordis-patch-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const userPatchPath = path.join(root, 'user-cordis.patch.yml')
  await writeFile(userPatchPath, [
    '- id: auxiliary-model-session-title',
    '  config:',
    '    model:',
    '      provider: deepseek-official',
    '      model: deepseek-flash',
    '- id: session-environment',
    '  disabled: false',
    '',
  ].join('\n'), 'utf8')
  const userPatches = loadOverlayPatches('dsh-tavern-test', userPatchPath)
  const userWarnings = []
  const composedWithUser = composeEntries([basePatches, tavernPatches, userPatches], msg => userWarnings.push(msg))
  const overriddenTitle = composedWithUser.find(row => row.id === 'auxiliary-model-session-title')
  const overriddenEnv = composedWithUser.find(row => row.id === 'session-environment')
  assert.deepEqual(overriddenTitle.config, { model: { provider: 'deepseek-official', model: 'deepseek-flash' } })
  assert.doesNotThrow(() => new AuxSlotConfig(overriddenTitle.config))
  assert.equal(overriddenEnv.disabled, false)
  assert.equal(
    userWarnings.some(w => w.includes('session-environment') || w.includes('auxiliary-model-session-title')),
    false,
  )

  // 3. Boot real dsh-auxiliary-model + dsh-auxiliary-model/slot to confirm runtime routing matches composed configs.
  async function bootTitleRoute(slotConfig, label) {
    const cfgFile = path.join(root, `aux-${label}.yml`)
    const entries = [
      { id: 'dsh-llm', name: pathToFileURL(bootRequire.resolve('@deepseek-ai/dsh-llm')).href },
      { id: 'auxiliary-model', name: auxIndexUrl },
      { id: 'auxiliary-model-session-title', name: auxSlotUrl, config: slotConfig },
    ]
    await writeFile(cfgFile, entries.map(row => {
      let yaml = `- id: ${row.id}\n  name: ${JSON.stringify(row.name)}\n`
      if (row.config) {
        if (typeof row.config.model === 'string') {
          yaml += `  config:\n    model: ${row.config.model}\n`
        } else {
          yaml += `  config:\n    model:\n      provider: ${row.config.model.provider}\n      model: ${row.config.model.model}\n`
        }
      }
      return yaml
    }).join(''), 'utf8')
    const ctx = await boot(`dsh-040-aux-${label}`, cfgFile)
    t.after(() => ctx.stop?.() ?? ctx.dispose?.())
    const primary = { provider: 'third-party-openai', model: 'gpt-4.1-mini' }
    return await ctx.auxiliaryModel.select(
      { id: 'session-title', defaultModel: 'auxiliary', defaultEffort: 'inherit' },
      () => {},
      primary,
      new AbortController().signal,
    )
  }

  const defaultSelected = await bootTitleRoute(titleSlotRow.config, 'default-primary')
  assert.deepEqual(
    defaultSelected.route,
    { provider: 'third-party-openai', model: 'gpt-4.1-mini' },
    'Tavern default auxiliary-model-session-title: primary must keep third-party primary model',
  )

  const overriddenSelected = await bootTitleRoute(overriddenTitle.config, 'user-override')
  assert.deepEqual(
    overriddenSelected.route,
    { provider: 'deepseek-official', model: 'deepseek-flash' },
    'User profile cordis.patch.yml override must take precedence at runtime',
  )

  // 4. Older 0.2/0.3 base (missing session-environment & auxiliary-model-session-title): warns and skips cleanly without failing startup.
  const legacyBaseLayer = [
    {
      insert: [
        { id: 'sandbox-policy', name: '@deepseek-ai/dsh-sandbox-policy', config: { mode: 'workspace-write' } },
        { id: 'approval', name: '@deepseek-ai/dsh-user-approval', config: { policy: 'ask' } },
        { id: 'agent-preset-registry', name: '@deepseek-ai/dsh-agent-preset', config: { default: 'standard' } },
      ],
    },
  ]
  const legacyWarnings = []
  const composedLegacy = composeEntries([legacyBaseLayer, tavernPatches], msg => legacyWarnings.push(msg))
  assert.equal(composedLegacy.find(row => row.id === 'approval')?.config?.policy, 'never')
  assert.equal(composedLegacy.find(row => row.id === 'agent-preset-registry')?.config?.default, 'tavern')
  assert.ok(composedLegacy.find(row => row.id === 'dsh-tavern'), 'dsh-tavern insert must still succeed on legacy base')
  assert.ok(composedLegacy.find(row => row.id === 'preset-tavern'), 'preset-tavern insert must still succeed on legacy base')
  assert.equal(composedLegacy.find(row => row.id === 'session-environment'), undefined)
  assert.equal(composedLegacy.find(row => row.id === 'auxiliary-model-session-title'), undefined)
  assert.ok(
    legacyWarnings.some(w => w.includes('session-environment') && w.includes('not found')),
    'legacy base must emit not-found warning for session-environment instead of throwing',
  )
  assert.ok(
    legacyWarnings.some(w => w.includes('auxiliary-model-session-title') && w.includes('not found')),
    'legacy base must emit not-found warning for auxiliary-model-session-title instead of throwing',
  )
})

test('real DSH: import legacy .dshtransfer, resume a turn, and export for older hosts', native, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  // Trigger lazy host-session-patch preload on dsh-session before booting dsh-session-data-persisted.
  await import(new URL('../../dsh-session/lib/index.js', bootUrl).href).catch(() => {})
  const { boot } = await import(bootUrl.href)
  const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
  const { resolveSessionPluginEntries } = await import('./fixtures/dsh-session-boot.mjs')

  const jsonlUrl = new URL('../../dsh-session-persistence-jsonl/lib/index.js', bootUrl)
  const hasJsonl = await import(jsonlUrl.href).then(() => true, () => false)
  if (!hasJsonl) { t.skip('host lacks dsh-session-persistence-jsonl'); return }

  const root = await mkdtemp(path.join(tmpdir(), 'dsh-040-real-xver-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot04 = path.join(root, 'data-04')
  const resourcesDir04 = path.join(dataRoot04, 'resources')
  const sessionsRoot04 = path.join(root, 'sessions-04')
  const dataRoot03 = path.join(root, 'data-03')
  await mkdir(resourcesDir04, { recursive: true })
  await mkdir(sessionsRoot04, { recursive: true })
  await mkdir(path.join(dataRoot03, 'resources'), { recursive: true })

  // Boot real 0.4.0 host WITHOUT session-environment (matching tavern-plugin/cordis.patch.yml disabled: true).
  const sessionEntries = await resolveSessionPluginEntries(bootUrl)
  const nativeToolUrl = new URL('../../dsh-tool-registry-native/lib/index.js', bootUrl)
  const hasNativeTool = await import(nativeToolUrl.href).then(() => true, () => false)
  const entries = [
    { id: 'dsh-fs-local', url: new URL('../../dsh-fs-local/lib/index.js', bootUrl).href },
    { id: 'dsh-working-directory', url: new URL('../../dsh-working-directory/lib/index.js', bootUrl).href },
    { id: 'dsh-session-persistence-jsonl', url: jsonlUrl.href, config: { root: sessionsRoot04, compression: 'none' } },
    { id: 'dsh-system-prompt', url: new URL('../../dsh-system-prompt/lib/index.js', bootUrl).href },
    { id: 'dsh-tools', url: new URL('../../dsh-tools/lib/index.js', bootUrl).href },
    ...(hasNativeTool ? [{ id: 'dsh-tool-registry-native', url: nativeToolUrl.href }] : []),
    { id: 'dsh-agent', url: new URL('../../dsh-agent/lib/index.js', bootUrl).href },
    { id: 'dsh-llm', url: new URL('../../dsh-llm/lib/index.js', bootUrl).href },
    ...sessionEntries,
    { id: 'dsh-session-projection', url: new URL('../../dsh-session-projection/lib/index.js', bootUrl).href },
    { id: 'dsh-session-query', url: new URL('../../dsh-session-query/lib/index.js', bootUrl).href },
    { id: 'dsh-token-meter', url: new URL('../../dsh-token-meter/lib/index.js', bootUrl).href },
    { id: 'dsh-commands', url: new URL('../../dsh-commands/lib/index.js', bootUrl).href },
    { id: 'dsh-agent-loop', url: new URL('../../dsh-agent-loop/lib/index.js', bootUrl).href },
  ]
  const cfgPath = path.join(root, 'host-04.yml')
  await writeFile(cfgPath, entries.map(({ id, url, config }) =>
    `- id: ${id}\n  name: ${url}\n` + (config ? `  config:\n    root: ${JSON.stringify(config.root)}\n    compression: ${config.compression}\n` : '')
  ).join(''), 'utf8')
  const ctx = await boot('dsh-040-real-xver', cfgPath)
  t.after(() => ctx.stop?.() ?? ctx.dispose?.())

  if (typeof ctx.get('sessionData')?.create !== 'function' || typeof ctx.get('agents')?.createFromData !== 'function') {
    t.skip('host does not expose sessionData.create + agents.createFromData')
    return
  }

  class EchoAdapter extends LlmAdapter {
    async resolveModel(provider, id) {
      return { provider, id, name: id, context: { contextWindow: 32768 }, defaultMaxTokens: 2048 }
    }
    async prepareCall(provider, model, signal) {
      return {
        model: await this.resolveModel(provider, model, signal),
        stream: () => this.stream(),
      }
    }
    async *stream() {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '0.4 续玩回复：雨声渐歇，巷口亮起灯笼。' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '0.4 续玩回复：雨声渐歇，巷口亮起灯笼。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['deepseek-official', 'xver-fake'], new EchoAdapter())

  // Spy on the host APIs that acquire the seeded Session and start its Agent.
  const realSessionData = ctx.get('sessionData')
  const realAgents = ctx.get('agents')
  const callLog = []
  let closeCalls = 0
  const spySessionData = {
    async create(sessionId, meta, options) {
      callLog.push('sessionData.create')
      const data = await realSessionData.create(sessionId, meta, options)
      const origClose = data.close.bind(data)
      data.close = async () => { closeCalls++; return await origClose() }
      return data
    },
  }
  const spyAgents = new Proxy(realAgents, {
    get(target, prop, receiver) {
      if (prop === 'createFromData') {
        return async (...args) => {
          callLog.push('agents.createFromData')
          assert.equal(args[1].mode, 'create')
          return await target.createFromData(...args)
        }
      }
      if (prop === 'create') {
        return async (...args) => {
          callLog.push('agents.create')
          return await target.create(...args)
        }
      }
      const val = Reflect.get(target, prop, receiver)
      return typeof val === 'function' ? val.bind(target) : val
    },
  })

  const workspaceSessions04 = new Set()
  const fakeWorkspace04 = {
    id: 'ws-real-04',
    attachSession: async id => { workspaceSessions04.add(id) },
    detachSession: async id => { workspaceSessions04.delete(id) },
  }
  const wrappedCtx04 = {
    get(name) {
      if (name === 'sessionData') return spySessionData
      if (name === 'agents') return spyAgents
      if (name === 'workspaceRegistry') {
        return {
          resolveByPath: async () => fakeWorkspace04,
          resolveBySession: id => (workspaceSessions04.has(id) ? fakeWorkspace04 : undefined),
        }
      }
      if (name === 'attachments') return { saveImage: async () => 'att', saveFile: async () => 'att' }
      return ctx.get(name)
    },
  }

  const publishedChats04 = new Map()
  let uidCounter = 0
  const loaders04 = createSaveTransferLoaders({
    ctx: wrappedCtx04,
    dataRoot: dataRoot04,
    tavernVersion: '3.7.0',
    hostCompatibility: { version: nativeVersion },
    uid: prefix => `${prefix}-real04-${++uidCounter}`,
    agentRegistry: realAgents,
    agentDefaultModel: { currentSelection: () => ({ provider: 'xver-fake', model: 'story' }) },
    sessionStore: ctx.get('sessions'),
    settlementJobs: { pending: () => false },
    chatPersistence: { readWorldSnapshot: async () => null },
    readChat: async id => publishedChats04.get(id),
    readChatRevision: async () => undefined,
    chatForSession: async sessionId => [...publishedChats04.values()].find(c => c.sessionId === sessionId),
    worldBooks: { bound: async () => null },
    presetLibrary: { snapshotDocuments: { hydrate: async s => s } },
    gameFootprint: { readSceneFiles: async () => [] },
    profileData: { writeBytes: async () => {} },
    fileResources: { list: async () => [], readText: async () => undefined, importCard: async () => 'cards/station.json' },
    cardPreparation: { create: () => ({}), present: () => ({ name: '站台旅人' }) },
    cardArchives: {},
    readCard: async () => ({ name: '站台旅人' }),
    deleteCard: async () => {},
    runtimePresets: { fullSnapshot: async () => null },
    sceneWorldbookArchive: { importForSave: async () => {}, forgetChat: async () => {}, exportSaveDigests: async () => [] },
    rawWriteChat: async state => ({ ...state, _storageRevision: 1 }),
    conversationRegistry: {
      publish: async saved => { publishedChats04.set(saved.id, saved) },
      remove: async id => { publishedChats04.delete(id) },
    },
    adoptConversationConfiguration: chat => chat,
    tavernPresetSetup: () => () => {},
    getPluginApi: () => ({
      exportGame: async () => ({ data: {}, media: { items: [] }, attachments: [] }),
      importGame: async () => {},
    }),
  })
  const harness04 = createTransferImportHarness({ loaders: loaders04, publishedChats: publishedChats04, dataRoot: dataRoot04 })

  // Step A: Build a 0.3-style .dshtransfer archive and import it into real 0.4.0.
  const save03Bytes = buildGameSave({
    chat: {
      id: 'chat-03-live',
      sessionId: 'session-03-live',
      mode: 'story',
      title: '书店夜归',
      cardPath: 'cards/station.json',
      cardName: '站台旅人',
      cardDefinitionSnapshot: { name: '站台旅人' },
      messages: [
        { role: 'user', text: '推开书店木门。' },
        { role: 'assistant', turn: 1, text: '铃铛轻响，暖黄灯光映在旧书架上。' },
      ],
    },
    revisions: [],
    session: {
      header: { id: 'session-03-live', agentPreset: 'tavern' },
      inheritedEventCount: 0,
      events: makeLegacy03Events('书店夜归'),
    },
    plugins: { data: {}, media: {}, attachments: [] },
    tavernVersion: '3.7.0',
    exportedAt: Date.now(),
  })
  const transfer03Bytes = packChatsTransferBundle({
    name: '0.3-live-export',
    chats: [{ key: 'chat-03-live', title: '书店夜归', fileName: 'bookstore.dshsave', content: save03Bytes }],
  })
  const bundle03 = readTransferBundle(transfer03Bytes)
  assert.deepEqual(bundle03.issues, [])
  const apply04 = await harness04.importer.apply({ manifest: bundle03.manifest, files: bundle03.files })
  assert.deepEqual(apply04.results[0].failed, [])
  assert.equal(apply04.results[0].added, 1)
  assert.deepEqual(callLog, ['sessionData.create', 'agents.createFromData'])
  assert.equal(closeCalls, 1)

  const imported04ChatId = apply04.results[0].chatIds[0]
  const imported04Chat = publishedChats04.get(imported04ChatId)
  assert.ok(imported04Chat)
  assert.equal(workspaceSessions04.has(imported04Chat.sessionId), true)

  // Step B: Resume the imported 0.3 session on real 0.4.0 AgentLoop and complete a new turn (with session-environment disabled).
  const resumedHandle = await realAgents.resume({
    resumeSessionId: imported04Chat.sessionId,
    agentOptions: { provider: 'xver-fake', model: 'story' },
  })
  try {
    resumedHandle.agent.followup({
      id: 'u-04-2',
      role: 'user',
      content: [{ type: 'text', text: '换好大衣走出书店。' }],
      source: { kind: 'human' },
    })
    await resumedHandle.agent.whenIdle()
    await ctx.get('sessions').flush(resumedHandle.agent.session)
    const liveEvents = resumedHandle.agent.session.snapshotEvents()
    assert.equal(
      liveEvents.some(e => e.type === 'environment/change'),
      false,
      'real 0.4.0 turn with session-environment disabled must not append environment/change',
    )
    assert.ok(
      liveEvents.some(e => e.type === 'assistant/message' && JSON.stringify(e.data).includes('0.4 续玩回复')),
      'real 0.4.0 AgentLoop must append the follow-up turn reply',
    )
  } finally {
    await resumedHandle.dispose()
  }

  // Record the new turn in chat state and export a real 0.4.0 .dshtransfer archive.
  publishedChats04.set(imported04ChatId, {
    ...imported04Chat,
    messages: [
      ...imported04Chat.messages,
      { role: 'user', text: '换好大衣走出书店。' },
      { role: 'assistant', turn: 2, text: '0.4 续玩回复：雨声渐歇，巷口亮起灯笼。' },
    ],
  })
  const collected04 = await harness04.transferChats.collect([imported04ChatId])
  assert.equal(collected04.length, 1)
  const save04Parsed = readGameSave(collected04[0].content, { tavernVersion: '3.7.0' })
  assert.equal(
    save04Parsed.session.events.some(e => e.type === 'environment/change'),
    false,
    'real 0.4.0 exported save must contain zero environment/change events',
  )
  assert.ok(
    save04Parsed.session.events.some(e => e.type === 'assistant/message' && JSON.stringify(e.data).includes('0.4 续玩回复')),
  )

  const transfer04Bytes = packChatsTransferBundle({
    name: '0.4-live-export',
    chats: collected04,
  })

  // Step C: Import that real 0.4.0 .dshtransfer archive into a strict 0.2/0.3 host (rejects environment/change & unknown events).
  const host03 = createMockHostRuntime({ mode: '0.2/0.3', dataRoot: dataRoot03 })
  const bundle04 = readTransferBundle(transfer04Bytes)
  assert.deepEqual(bundle04.issues, [])
  const apply03 = await host03.importer.apply({ manifest: bundle04.manifest, files: bundle04.files })
  assert.equal(apply03.results[0].added, 1)
  assert.deepEqual(apply03.results[0].failed, [])
  assert.deepEqual(host03.createdVia, ['agents.create'])

  const final03Chat = host03.publishedChats.get(apply03.results[0].chatIds[0])
  assert.ok(final03Chat)
  assert.equal(final03Chat.messages.length, 4)
  assert.equal(final03Chat.messages[3].text, '0.4 续玩回复：雨声渐歇，巷口亮起灯笼。')
  const final03Session = host03.persistedSessions.get(final03Chat.sessionId)
  assert.equal(final03Session.events.some(e => e.type === 'environment/change'), false)
  assert.ok(final03Session.events.length > makeLegacy03Events().length)
})
