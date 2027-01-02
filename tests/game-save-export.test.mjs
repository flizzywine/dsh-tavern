import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createGameSaveExporter } from '../tavern-plugin/lib/domain/game-save-export.js'
import { assertGameSaveExportable, createGameSaveSnapshot } from '../tavern-plugin/lib/domain/game-save-snapshot.js'
import { createGameSaveBuilder, readGameSave, withGameSaveFile } from '../tavern-plugin/lib/domain/game-save.js'
import { readZipEntries, writeZipChunks } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createTransferCatalog } from '../tavern-plugin/lib/domain/transfer-catalog.js'
import { createTransferChats } from '../tavern-plugin/lib/domain/transfer-chats.js'
import { sha256 } from '../tavern-plugin/lib/domain/transfer-bundle.js'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'
import { createTransferExportStore } from '../tavern-plugin/lib/domain/transfer-store.js'
import { createConversationHandlers } from '../tavern-plugin/lib/rpc/conversations.js'
import { createMaintenanceHandlers } from '../tavern-plugin/lib/rpc/maintenance.js'

function fixture({ images = true, missing = false, pluginFailure = false, mutate = false, worldbook = false, boundWorldbook = worldbook, preset = false, presetPath = 'presets/play.json', world = null } = {}) {
  const chat = { id: 'chat-a', sessionId: 'session-a', cardPath: 'cards/a.json', cardName: '卡', mode: 'script',
    _storageRevision: 2, messages: [{ role: 'assistant', turn: 1, text: '正文' }],
    cardDefinitionSnapshot: { raw: { name: '卡' } }, timeline: { checkpoints: [{ turn: 2, beforeRevision: 1 }] },
    ...(preset ? { runtimePresetPath: presetPath, runtimePresetSnapshot: { presetPath, presetName: '默认', digest: 'digest-1', presetRevision: sha256('{"preset":1}'),
      regexScripts: [{ scriptName: '去掉括号', findRegex: '/(\\()/g', replaceString: '（' }], front: [], middle: [], back: [] } } : {}),
    ...(worldbook ? { openingWorldbookSnapshot: { version: 1, libraryDigest: 'wb-digest', source: { kind: 'standalone', path: 'worldbooks/w.json' },
      document: { name: '书', entries: { '0': { uid: 0, key: ['a'], content: '很长的一本世界书'.repeat(50) } }, extensions: {} } } } : {}) }
  const old = { ...chat, _storageRevision: 1, timeline: { checkpoints: [] } }
  const image = id => ({ attachmentId: id, mediaType: 'image/gif' })
  const session = { header: { id: 'session-a' }, inheritedEventCount: 0,
    events: [{ seq: 0, type: 'session/title', data: { title: '旧名称' } }, { seq: 1, type: 'session/title', data: { title: ' 新 / 名称 ' } },
      { seq: 2, type: 'user/message', data: { image: image('message'), repeat: image('message') } }] }
  const reads = [], warnings = [], worldbookDigests = []
  const key = computeSceneTarget(chat, 1).key
  const files = [{ path: 'scene.json', content: Buffer.from(JSON.stringify({ image: image('scene'), deletedVersions: [image('deleted')] })) }]
  const exporter = createGameSaveExporter({
    chatForSession: async id => id === chat.sessionId ? chat : undefined,
    gameSaveSnapshot: createGameSaveSnapshot({ readChat: async () => structuredClone(chat), readSession: async () => structuredClone(session),
      readWorldSnapshot: world ? async () => structuredClone(world) : undefined, assertIdle() {} }),
    readChatRevision: async (id, revision) => { assert.equal(id, chat.id); assert.equal(revision, 1); return old },
    fileResources: { scriptForCard: async () => 'materials/story.txt', readText: async () => '剧本' },
    gameFootprint: { readSceneFiles: async () => { assert.equal(images, true); return files } },
    sceneWorldbookArchive: { exportSaveDigests: async digests => { worldbookDigests.push(...digests); return [] } },
    getAttachments: () => ({
      readImage: async ref => { reads.push(ref.attachmentId); if (missing) throw Error('missing'); return { data: Buffer.from('GIF89a') } },
      async *readFileStream(ref) { reads.push(ref.attachmentId); yield Buffer.from('audio'); yield Buffer.from('-bytes') }
    }),
    exportPluginData: async () => {
      if (mutate) chat._storageRevision++
      if (pluginFailure) throw Error('plugin unavailable')
      return { data: { version: 1, owners: {} }, media: { version: 1, items: [
        { id: 'current', turn: 1, key, attachment: { attachmentId: 'audio', name: 'voice.mp3' } },
        { id: 'duplicate', turn: 1, key, attachment: { attachmentId: 'audio', name: 'voice.mp3' } },
        { id: 'stale', turn: 1, key: 'other-branch', attachment: image('stale') }
      ] } }
    }, tavernVersion: '3.0.1', boundWorldbookPath: async () => boundWorldbook ? 'worldbooks/w.json' : '', warn: (...args) => warnings.push(args)
  })
  return { exporter, reads, warnings, session, chat, old, worldbookDigests }
}

test('迁移按每份修订的资源路径和内容去重，选错资源、缺项和同路径不同版本均保留原快照', async () => {
  const { exporter, chat, old } = fixture({ preset: true, worldbook: true })
  const book = chat.openingWorldbookSnapshot
  const preset = chat.runtimePresetSnapshot
  old.openingWorldbookSnapshot = { ...book, document: { ...book.document, name: 'old' } }
  old.runtimePresetSnapshot = { ...preset, presetRevision: sha256('old') }
  const chats = createTransferChats({ listSessions: async () => [chat], exportSave: exporter })
  const catalog = createTransferCatalog({ chats,
    worldBooks: { catalog: async () => ({ standalone: [book.source, { path: 'worldbooks/other.json' }] }),
      export: async () => ({ name: 'book', document: book.document }) },
    presetLibrary: { catalog: async () => ({ presets: [{ path: preset.presetPath }, { path: 'presets/other.json' }] }),
      export: async () => ({ name: 'preset.json', text: '{"preset":1}' }) }
  })
  async function collect(worldbooks, presets) {
    const { parts, files } = await catalog.collect({ chats: [chat.id], worldbooks, presets })
    return readGameSave(files.get(parts.find(p => p.kind === 'chats').items[0].entry))
  }
  for (const key of ['other', 'missing']) {
    const save = await collect(['worldbooks/' + key + '.json'], ['presets/' + key + '.json'])
    assert.deepEqual(save.chat.openingWorldbookSnapshot, book)
    assert.deepEqual(save.chat.runtimePresetSnapshot, preset)
  }
  const matching = await collect(['*'], ['*'])
  assert.equal(matching.chat.openingWorldbookSnapshot, undefined)
  assert.equal(matching.chat.runtimePresetSnapshot, undefined)
  assert.deepEqual(matching.revisions[0].state.openingWorldbookSnapshot, old.openingWorldbookSnapshot)
  assert.deepEqual(matching.revisions[0].state.runtimePresetSnapshot, old.runtimePresetSnapshot)
})

test('只在历史修订中出现的生图世界书随存档导出', async () => {
  const { exporter, old, chat, worldbookDigests } = fixture()
  const ref = character => ({ version: 1, digest: character.repeat(64) })
  chat.sceneOpeningWorldbook = ref('a')
  old.messages = [{ ...old.messages[0], sceneWorldbook: ref('b') }]
  await exporter(chat.sessionId)
  assert.deepEqual(worldbookDigests, ['a'.repeat(64), 'b'.repeat(64)])
})

test('同包带走预设时存档不再内嵌预设快照，但保留 runtimePresetPath 供导入重新冻结', async () => {
  const { exporter } = fixture({ preset: true })
  const full = readGameSave(Buffer.from((await exporter('session-a')).base64, 'base64'))
  assert.ok(full.chat.runtimePresetSnapshot?.regexScripts, '单独导出照旧自带快照')

  const bundledResources = new Map([['presets/play.json', sha256('{"preset":1}')]])
  const slim = readGameSave(Buffer.from((await exporter('session-a', { bundledResources })).base64, 'base64'))
  assert.equal(slim.chat.runtimePresetSnapshot, undefined)
  assert.equal(slim.chat.runtimePresetPath, 'presets/play.json', '记住这局用的是哪份预设')
  assert.equal(slim.revisions[0].state.runtimePresetSnapshot, undefined, '回退历史也不存')

  // 没有记下预设路径的局，导入端无从重新冻结，快照就必须留着。
  const noPath = fixture({ preset: true, presetPath: '' })
  const kept = readGameSave(Buffer.from((await noPath.exporter('session-a', { bundledResources })).base64, 'base64'))
  assert.ok(kept.chat.runtimePresetSnapshot)
})

test('未打包的预设从源机文档池补齐，当前和历史快照均可独立读取', async () => {
  const chat = { id: 'c1', sessionId: 's1', messages: [], runtimePresetPath: 'presets/a.json',
    runtimePresetSnapshot: { presetSnapshotRef: 'ref-a' }, timeline: { checkpoints: [{ beforeRevision: 1 }] } }
  const exporter = createGameSaveExporter({ chatForSession: async () => chat,
    gameSaveSnapshot: async (_, __, task) => task({ chat, session: { events: [] } }),
    readChatRevision: async () => ({ ...chat, _storageRevision: 1, timeline: {} }),
    hydratePreset: async snapshot => ({ ...snapshot, compatibilityPresetDocument: { name: 'frozen' } }),
    exportPluginData: async () => null })
  const save = readGameSave((await exporter('s1', { format: 'buffer', images: false })).buffer)
  for (const state of [save.chat, save.revisions[0].state]) {
    assert.equal(state.runtimePresetSnapshot.compatibilityPresetDocument.name, 'frozen')
  }
  assert.equal(chat.runtimePresetSnapshot.compatibilityPresetDocument, undefined)
})

test('导出存档不再内嵌人物卡文件或卡包，仅保留来源卡路径', async () => {
  const { exporter } = fixture()
  const exported = readGameSave(Buffer.from((await exporter('session-a')).base64, 'base64'))
  assert.equal(exported.card, null)
  assert.equal(exported.manifest.contents.card, false)
  assert.equal(exported.manifest.source.cardPath, 'cards/a.json')
  assert.equal(exported.manifest.source.cardName, '卡')
})

test('delivery=url 时存档和日志直接落盘并返回下载链接，不经过 base64', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-export-url-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const transferExports = createTransferExportStore({ root })
  const { exporter } = fixture()

  const raw = await exporter('session-a', { format: 'buffer' })
  assert.ok(Buffer.isBuffer(raw.buffer))
  assert.equal(raw.base64, undefined)

  const conv = createConversationHandlers({ exportGameSave: exporter, transferExports, str: v => v == null ? '' : String(v) })
  const saveRes = await conv.exportGameSave({ sessionId: 'session-a', delivery: 'url' })
  assert.equal(saveRes.base64, undefined)
  assert.match(saveRes.downloadUrl, /^\/api\/dsh-tavern\/transfer-export\/.+\.dshsave\?token=/)
  const saveToken = new URL(saveRes.downloadUrl, 'http://x').searchParams.get('token')
  const storedSave = await transferExports.take(saveToken)
  assert.equal(saveRes.bytes, storedSave.bytes)
  const saveChunks = []
  for await (const chunk of storedSave.stream()) saveChunks.push(chunk)
  const saveBytes = Buffer.concat(saveChunks)
  assert.equal(saveBytes.length, saveRes.bytes)
  const read = readGameSave(saveBytes)
  assert.equal(read.manifest.source.cardPath, 'cards/a.json')

  const logBuf = Buffer.from('PK-log-zip-bytes')
  const maint = createMaintenanceHandlers({
    exportTavernLogs: async (_id, options) => {
      assert.equal(options?.format, 'buffer')
      return { filename: 'logs.zip', buffer: logBuf, bytes: logBuf.length }
    },
    transferExports, str: v => v == null ? '' : String(v)
  })
  const logRes = await maint.exportTavernLogs({ sessionId: 'session-a', delivery: 'url' })
  assert.equal(logRes.base64, undefined)
  assert.match(logRes.downloadUrl, /^\/api\/dsh-tavern\/transfer-export\/logs\.zip\?token=/)
  assert.equal(logRes.bytes, logBuf.length)
})

test('导出存档只挡正在运行的前台生成或后台结算，不被历史残留状态或未回复输入阻塞', () => {
  const stale = {
    id: 'chat-stale', sessionId: 'session-stale', mode: 'story',
    regenInProgress: true, settleStatus: 'pending',
    mvu: { enabled: true, openingInitialization: { status: 'pending' } },
    timeline: {
      operations: {
        body: { kind: 'body', status: 'completed', background: { phase: 'pending' } },
        agent: { kind: 'agent', status: 'running' }
      }
    },
    messages: [{ role: 'assistant', turn: 1, text: '开场' }, { role: 'user', text: '尚未产生正文的输入' }]
  }
  assert.equal(assertGameSaveExportable(stale), true)
  assert.throws(() => assertGameSaveExportable(null), /找不到要导出的对话/)
  assert.throws(() => assertGameSaveExportable({ ...stale, mode: 'card' }), /只有游玩对话可以导出存档/)
  assert.throws(() => assertGameSaveExportable(stale, { agentRunning: true }), /当前正文仍在生成，请等待完成后再导出/)
  assert.throws(() => assertGameSaveExportable(stale, { settlementRunning: true }), /当前轮次正在状态结算，请等待完成后再导出/)
})

test('下载文件通过快照复检后才发布，复检失败不留下令牌或半包', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'save-staging-'))
  const transferExports = createTransferExportStore({ root })
  t.after(async () => { transferExports.close(); await rm(root, { recursive: true, force: true }) })
  const { exporter } = fixture({ mutate: true })
  const handler = createConversationHandlers({ exportGameSave: exporter, transferExports })
  await assert.rejects(handler.exportGameSave({ sessionId: 'session-a', delivery: 'url' }), /导出期间游戏发生变化/)
  assert.deepEqual(await readdir(root), [])
})

test('并行压缩保留消息就地修改、回退分支、会话和按需读取的二进制附件', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'save-media-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const text = '长局正文'.repeat(160000)
  const chat = { id: 'chat-a', sessionId: 'session-a', messages: [{ role: 'assistant', text, swipes: [text, '候选'] }] }
  const session = { header: { id: chat.sessionId }, events: [{ type: 'turn/end', seq: 0, text }] }
  const writer = createGameSaveBuilder(chat)
  await writer.addCurrent(chat, session)
  chat.messages[0].swipes[1] = '修改'
  await writer.addRevision(3, chat)
  await writer.addRevision(2, chat)
  chat.messages.length = 0
  await writer.addRevision(1, chat)
  const bytes = createHash('shake256', { outputLength: 600000 }).update('binary').digest()
  const attachment = await writer.addAttachment('plugins', 0, { attachmentId: 'p', data: bytes })
  assert.equal(attachment.data, undefined)
  const buffer = await writer.finalize({ plugins: { data: {}, media: {}, attachments: [attachment] } })
  const packs = [...readZipEntries(buffer)].filter(([name]) => name.startsWith('nodes/'))
  assert.equal(packs.reduce((sum, [, bytes]) => sum + bytes.toString().split(text).length - 1, 0), 1)
  const save = readGameSave(buffer)
  assert.equal(save.chat.messages[0].text, text)
  assert.equal(save.chat.messages[0].swipes[0], text)
  assert.equal(save.chat.messages[0].swipes[1], '候选')
  assert.deepEqual(save.revisions.map(item => item.state.messages[0]?.swipes[1]), [undefined, '修改', '修改'])
  assert.deepEqual(save.session, session)
  assert.deepEqual(save.plugins.attachments[0].data, bytes)
  const file = path.join(root, 'save.dshsave')
  await writeFile(file, buffer)
  await withGameSaveFile(file, undefined, async opened => {
    assert.equal(typeof opened.plugins.attachments[0].data, 'function')
    assert.deepEqual(await opened.plugins.attachments[0].data(), bytes)
    assert.deepEqual([...opened.readRevisions()], save.revisions)
  })
  buffer[buffer.indexOf(bytes)] ^= 1
  await writeFile(file, buffer)
  await assert.rejects(withGameSaveFile(file, undefined, opened => opened.plugins.attachments[0].data()), /校验和/)
})

test('分段复检覆盖会话头、空事件和正文就地变化', async () => {
  const chat = { id: 'g', sessionId: 's', _storageRevision: 1 }
  const session = { header: { id: 's' }, inheritedEventCount: undefined, events: [], extra: true }
  const capture = createGameSaveSnapshot({ readSession: async () => session, readChat: async () => chat, assertIdle() {} })
  await capture('g', 's', async () => {})
  session.events.push({ data: '正文\n😀' }, { data: '候选' })
  await capture('g', 's', async ({ sessionBytes }) => assert.equal(sessionBytes.toString(), JSON.stringify(session)))
  await assert.rejects(capture('g', 's', async () => { session.events[1].data = '新候选' }), /导出期间/)
  await assert.rejects(capture('g', 's', async () => { session.header.id = 'changed' }), /导出期间/)
})

test('分块写包跨缓冲区短写后从原位置继续，无进展时终止', async () => {
  const parts = Array.from({ length: 300 }, (_, index) => Buffer.from(String(index)))
  const received = []
  await writeZipChunks({ async writev(batch) {
    const bytes = Buffer.concat(batch).subarray(0, 13)
    received.push(bytes)
    return { bytesWritten: bytes.length }
  } }, parts)
  assert.deepEqual(Buffer.concat(received), Buffer.concat(parts))
  await assert.rejects(writeZipChunks({ writev: async () => ({ bytesWritten: 0 }) }, parts), /未完成/)
})
