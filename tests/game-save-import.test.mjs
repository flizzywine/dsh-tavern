import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sceneSaveKeyMap } from '../tavern-plugin/lib/domain/scene-save.js'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'
import { buildGameSave, collectSaveRevisions, openGameSave } from '../tavern-plugin/lib/domain/game-save.js'
import { createGameSaveExporter } from '../tavern-plugin/lib/domain/game-save-export.js'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { conversationStateAtMessage } from '../tavern-plugin/lib/domain/conversation-fork-point.js'
import { createGameSaveImporter } from '../tavern-plugin/lib/domain/game-save-import.js'
import { createGameSaveResources } from '../tavern-plugin/lib/domain/game-save-resources.js'
import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createConversationHandlers } from '../tavern-plugin/lib/rpc/conversations.js'
import { createUploads } from '../tavern-plugin/lib/domain/uploads.js'

function archive(world = null, historyMessages) {
  const state = { id: 'old-chat', sessionId: 'old-session', mode: 'story', cardPath: 'cards/a.json',
    cardDefinitionSnapshot: { name: 'A' }, messages: [{ role: 'assistant', turn: 1, text: '故事' }],
    timeline: { checkpoints: [{ beforeRevision: 7 }], operations: { old: {} } }, regenRecovery: { id: 'old' } }
  return { fileB64: buildGameSave({ chat: state, world, revisions: [{ revision: 7, state: { ...state, messages: historyMessages ?? state.messages, timeline: { branchId: 'branch-1', revision: 7 } } }],
    session: { header: { id: 'old-session' }, events: [{ seq: 0, type: 'turn/end', data: { turn: 1 } }] },
    plugins: { data: {}, media: {}, attachments: [] }, tavernVersion: '3.0.1' }).toString('base64') }
}
async function harness(t, fail = '', options = {}) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'save-import-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const calls = [], states = [], metadata = []
  let release
  const op = async name => { calls.push(name); if (name === fail) throw new Error('failed ' + name) }
  const run = createGameSaveImporter({ tavernVersion: '3.0.1', dataRoot,
    newChatId: () => 'new-chat', newSessionId: () => 'new-session',
    prepareGameSaveResources: async () => { await op('resources'); if (release) await release; return { cardPath: 'cards/new.json', rollback: () => op('rollback') } },
    readCard: async () => ({}), getAttachments: () => ({}), profileData: {},
    rawWriteChat: async (state, options) => { await op('write'); states.push(structuredClone(state)); metadata.push(options); return { ...state, _storageRevision: states.length } },
    conversationRegistry: { publish: () => op('publish'), remove: () => op('remove-chat') },
    sceneWorldbookArchive: { forgetChat: () => op('forget-scene') },
    pluginApi: { importGame: () => op('plugins') },
    sessions: { create: async input => { await op('create'); assert.equal(input.sessionId, 'new-session'); return { agent: { session: {} }, dispose: () => op('dispose') } },
      flush: () => op('flush'), attach: () => op('attach'), detach: () => op('detach'), remove: () => op('remove-session') },
    ...options
  })
  return { dataRoot, run, calls, states, metadata, hold(promise) { release = promise } }
}

test('旧存档发布失败只清理新建的卡，保留异路径复用的卡和剧本绑定', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'save-card-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const resources = createFileResourceStore({ dataRoot })
  const cardPreparation = createCardPreparation({ id: () => 'card-test', now: Date.now })
  const payload = { kind: 'text', name: 'local.json', text: JSON.stringify({ name: 'Alice', description: 'story' }) }
  const local = await resources.importCard(payload, cardPreparation.create({ kind: 'import', payload }))
  const script = await resources.importText('source', { name: 'story.txt', text: 'local story' })
  await resources.bindMaterial(local, script)
  const h = await harness(t, 'publish', { prepareGameSaveResources: createGameSaveResources({ resources, cardPreparation }) })
  for (const name of ['Alice', 'Bob']) {
    const bytes = buildGameSave({
      chat: { id: 'old-chat', sessionId: 'old-session', cardPath: 'cards/source.json', messages: [] },
      revisions: [], session: { header: { id: 'old-session' }, events: [{ seq: 0, type: 'turn/end' }] },
      card: { payload: { ...payload, name: 'source.json', text: JSON.stringify({ name, description: 'story' }) } }
    })
    await assert.rejects(h.run({ fileB64: bytes.toString('base64') }), /failed publish/)
    assert.equal(h.states.at(-1).cardPath === local, name === 'Alice')
    assert.deepEqual(await resources.list('card'), [local])
    assert.equal(await resources.scriptForCard(local), script)
  }
})

test('整局迁移后分叉优先使用结算态，旧检查点使用正文完成态，缺失的引用不指向新局', async t => {
  const messages = [1, 2, 3].flatMap(turn => [{ role: 'user', text: 'in' + turn }, { role: 'assistant', turn, text: 'out' + turn }])
  const state = (revision, length, hp) => ({
    id: 'old-chat', sessionId: 'old-session', cardPath: 'cards/a.json', _storageRevision: revision,
    messages: messages.slice(0, length), mvu: { enabled: true }, variables: { hp }, settleStatus: 'done'
  })
  const chat = { ...state(40, 6, 7), timeline: {
    schemaVersion: 1, branchId: 'source-branch', revision: 3,
    checkpoints: [{ id: 'first', turn: 1, beforeRevision: 10, afterRevision: 11, operationId: 'first' },
      { id: 'second', turn: 2, beforeRevision: 20, afterRevision: 21 }, { id: 'third', turn: 3, beforeRevision: 30, afterRevision: 31 }],
    operations: { first: { settledRevision: 12 } }
  } }
  const history = new Map([state(10, 1, 10), { ...state(11, 2, 10), settleStatus: 'pending' },
    state(12, 2, 9), state(20, 3, 9), state(21, 4, 8), state(30, 5, 8)].map(s => [s._storageRevision, s]))
  const session = { header: { id: chat.sessionId }, events: [{ seq: 0, type: 'turn/end' }] }
  const exporter = createGameSaveExporter({
    chatForSession: async () => chat,
    gameSaveSnapshot: async (_chatId, _sessionId, collect) => collect({ chat, session }),
    readChatRevision: async (_chatId, revision) => history.get(revision),
    exportPluginData: async () => null,
  })
  const { base64: fileB64, revisions } = await exporter(chat.sessionId, { images: false })
  assert.equal(revisions, 6)
  const h = await harness(t)
  await h.run({ fileB64 })
  const stored = h.states.map((s, index) => ({ ...s, _storageRevision: index + 1 }))
  const current = stored.at(-1)
  assert.deepEqual(current.timeline.operations, {})
  assert.deepEqual(current.timeline.checkpoints.map(c => [c.beforeRevision, c.afterRevision]), [[1, 3], [4, 5], [6, undefined]])
  for (const [index, hp] of [[1, 9], [3, 8]]) {
    const fork = await conversationStateAtMessage(current, index, async (_, revision) => stored[revision - 1])
    assert.equal(fork.state.mvu.enabled, true)
    assert.equal(fork.state.variables.hp, hp)
  }
  const timeline = createStoryTimeline()
  const target = timeline.rollbackTarget({ chat: current })
  const beforeChat = stored[target.beforeRevision - 1]
  const restored = timeline.apply({ chat: current, intent: { kind: 'turn.rollback', turn: 3, beforeChat } }).chat
  assert.deepEqual(restored.messages, messages.slice(0, 5))
  assert.equal(restored.variables.hp, 8)
  const latest = await harness(t)
  await latest.run({ fileB64, latestOnly: true })
  assert.equal(latest.states.length, 1)
  assert.deepEqual(latest.states[0].timeline.checkpoints, [])
})

test('最新结算修订恰好是导出时的当前进度，导入续玩后仍能从该结算态分叉', async t => {
  const chat = { id: 'old-chat', sessionId: 'old-session', cardPath: 'cards/a.json', _storageRevision: 12,
    messages: [{ role: 'user', text: 'walk' }, { role: 'assistant', turn: 1, text: 'done' }],
    timeline: { checkpoints: [{ beforeRevision: 10, afterRevision: 11, operationId: 'walk' }],
      operations: { walk: { settledRevision: 12 } } }, variables: { hp: 8 }, settleStatus: 'done' }
  const revisions = await collectSaveRevisions(chat, async (_, revision) => {
    if (revision === 10) return { ...chat, messages: chat.messages.slice(0, 1), timeline: {}, _storageRevision: 10 }
    if (revision === 11) return { ...chat, variables: { hp: 10 }, timeline: {}, _storageRevision: 11, settleStatus: 'pending' }
  })
  const h = await harness(t)
  await h.run({ fileB64: buildGameSave({ chat, revisions,
    session: { header: { id: chat.sessionId }, events: [{ seq: 0, type: 'turn/end' }] } }).toString('base64') })
  const states = h.states.map((s, i) => ({ ...s, _storageRevision: i + 1 }))
  const continued = { ...states.at(-1), _storageRevision: states.length + 1,
    messages: [...chat.messages, { role: 'user', text: 'next' }, { role: 'assistant', turn: 2, text: 'next' }] }
  const fork = await conversationStateAtMessage(continued, 1, async (_, revision) => states[revision - 1])
  assert.equal(fork.state.variables.hp, 8)
})

test('沿用第 1 版存档包的整块引用导入旧正文', async t => {
  const messages = [{ role: 'assistant', turn: 1, text: '旧存档正文' }]
  const contents = { revisions: [], card: false, script: false, sceneImages: false }
  const fileB64 = writeZipEntries([
    { path: 'manifest.json', content: JSON.stringify({ format: 'dsh-tavern-save', formatVersion: 1,
      source: { cardPath: 'cards/a.json' }, contents }) },
    { path: 'chat/current.json', content: JSON.stringify({ id: 'old-chat', sessionId: 'old-session',
      cardPath: 'cards/a.json', messages: { $dshSaveBlob: 'old-messages' } }) },
    { path: 'blobs/old-messages.json', content: JSON.stringify(messages) },
    { path: 'session/foreground.json', content: JSON.stringify({ header: { id: 'old-session' }, events: [{ seq: 0, type: 'turn/end' }] }) },
  ]).toString('base64')
  const h = await harness(t)
  await h.run({ fileB64 })
  assert.deepEqual(h.states.at(-1).messages, messages)
})

test('import RPC reads a raw uploaded save and releases the upload', async t => {
  const h = await harness(t)
  const uploads = createUploads({ root: h.dataRoot })
  const { id } = await uploads.receive(Readable.from([Buffer.from(archive().fileB64, 'base64')]))
  const handlers = createConversationHandlers({ importGameSave: h.run, uploads })
  assert.equal((await handlers.importGameSave({ uploadId: id })).sessionId, 'new-session')
  await assert.rejects(uploads.take(id), { code: 'TAVERN_NOT_FOUND' })
})

for (const failure of ['create', 'flush', 'plugins', 'publish']) test('import compensates after ' + failure + ' failure and releases admission', async t => {
  const h = await harness(t, failure)
  await assert.rejects(h.run(archive()), /failed/)
  assert.ok(h.calls.includes('remove-chat'))
  assert.ok(h.calls.includes('rollback'))
  // A failure before acquisition gives us no authority to remove or detach a session.
  assert.equal(h.calls.includes('detach'), failure !== 'create')
  assert.equal(h.calls.includes('remove-session'), failure !== 'create')
  assert.equal(h.calls.includes('dispose'), failure !== 'create')
  if (failure !== 'publish') assert.equal(h.calls.includes('publish'), false)
  await assert.rejects(h.run(archive()), /failed/)
  assert.equal(h.calls.filter(name => name === 'resources').length, 2)
})

test('历史修订缺少可选舞台绑定时，保留正文、发布当前进度并报告跳过的位置', async t => {
  const h = await harness(t)
  const result = await h.run(archive(null, [{ role: 'assistant', text: '旧正文', stageDirectionAssetPacks: {} }]))
  assert.deepEqual(result.warnings, ['历史修订 7，第 1 条消息：已跳过无法绑定的演出记录。'])
  assert.deepEqual(h.states[0].messages, [{ role: 'assistant', text: '旧正文' }])
  assert.equal(h.states[1].messages[0].text, '故事')
  assert.ok(h.calls.includes('publish'))
})

test('same source import cannot overlap; completion allows another import', async t => {
  const h = await harness(t)
  let release
  h.hold(new Promise(resolve => { release = resolve }))
  const first = h.run(archive())
  await assert.rejects(h.run(archive()), /正在导入/)
  release()
  await first
  await h.run(archive())
})

test('导入把可选权威世界只用于当前 head，并拒绝非法来源坐标', async t => {
  const world = { position: null, swipe: 0, messageUid: 'deleted-source', world: { variables: { stat_data: { gold: 44 } } } }
  const h = await harness(t)
  await h.run(archive(world))
  assert.equal(h.metadata[0].worldSelection, undefined, '历史 revision 仍按各自 Chat 恢复')
  assert.deepEqual(h.metadata.at(-1).worldSelection, { selected: world })
  const invalid = await harness(t)
  await assert.rejects(invalid.run(archive({ ...world, position: 99 })), /世界状态不完整/)
})

test('旧存档在导入时一次性采用本机配置，发布后不再由读取方迁移改写', async t => {
  const h = await harness(t, '', { adoptConfiguration: chat => ({ ...chat, backgroundConfigVersion: 1, conversationFeaturesVersion: 1 }) })
  await h.run(archive())
  assert.equal(h.states.length, 2)
  for (const state of h.states) {
    assert.equal(state.backgroundConfigVersion, 1)
    assert.equal(state.conversationFeaturesVersion, 1)
  }
})

test('导入会把旧存档里残留的进行中 settleStatus 归位为 idle', async t => {
  const h = await harness(t)
  const state = {
    id: 'old-chat', sessionId: 'old-session', mode: 'story', cardPath: 'cards/a.json',
    cardDefinitionSnapshot: { name: 'A' }, settleStatus: 'running',
    messages: [{ role: 'assistant', turn: 1, text: '故事' }, { role: 'user', text: '未回复输入' }],
    timeline: { checkpoints: [], operations: { stale: { kind: 'agent', status: 'running' } } }
  }
  const fileB64 = buildGameSave({
    chat: state, world: null, revisions: [],
    session: { header: { id: 'old-session' }, events: [{ seq: 0, type: 'turn/end', data: { turn: 1 } }] },
    plugins: { data: {}, media: {}, attachments: [] }, tavernVersion: '3.0.1'
  }).toString('base64')
  await h.run({ fileB64 })
  assert.equal(h.states[0].settleStatus, 'idle')
  assert.deepEqual(h.states[0].timeline.operations, {})
  assert.equal(h.states[0].messages.at(-1).role, 'user')
})

test('逐份读取历史时独立展开，写第一份前已索引后续分支的插图和世界书', async t => {
  const chat = { id: 'old-chat', sessionId: 'old-session', cardPath: 'cards/a.json', messages: [] }
  const ref = { version: 1, digest: 'a'.repeat(64) }
  const branch = { ...chat, messages: [{ role: 'assistant', turn: 1, text: '另一分支', sceneWorldbook: ref }] }
  const key = computeSceneTarget(branch, 1).key
  const next = computeSceneTarget({ ...branch, id: 'new-chat' }, 1).key
  const bytes = buildGameSave({ chat, revisions: [
    { revision: 1, state: { ...chat, path: 'abc' + key + key + '.json' } },
    { revision: 2, state: branch }
  ], scene: { files: [], attachments: [], worldbooks: [] },
  session: { header: { id: chat.sessionId }, events: [{ seq: 0, type: 'turn/end' }] }, tavernVersion: '3.0.1' })
  const save = openGameSave(bytes)
  assert.equal(save.revisions, undefined)
  save.readRevisions().next().value.state.messages.push({})
  assert.deepEqual(save.readRevisions().next().value.state.messages, [])
  let refs
  const h = await harness(t, '', { sceneWorldbookArchive: { importForSave: async (_, map) => { refs = [...map.values()] } } })
  await h.run({ fileB64: bytes.toString('base64') })
  assert.equal(h.states[0].path, 'abc' + next + next + '.json')
  assert.deepEqual(refs, [{ digest: ref.digest, turn: 1 }])
})

test('损坏的历史在安装资源前被拒绝', async t => {
  const h = await harness(t)
  await assert.rejects(h.run(archive(null, {})), /存档内容不完整/)
  assert.deepEqual(h.calls, [])
})

test('重复数据块只共享不可变内容，重写长正文、对象键和历史修订不互相污染', async t => {
  const text = '旧局🌙'.repeat(2048) + 'old-chat/old-session'
  const chat = { id: 'old-chat', sessionId: 'old-session', cardPath: 'cards/a.json',
    messages: [{ role: 'assistant', turn: 1, text, swipes: [text], custom: { 'old-chat': text } }] }
  const archive = buildGameSave({ chat, revisions: [1, 2].map(revision => ({ revision, state: chat })),
    session: { header: { id: chat.sessionId }, events: [{ seq: 0, type: 'turn/end' }] }, tavernVersion: '3.0.1' })
  const save = openGameSave(archive)
  save.chat.messages[0].swipes[0] = '修改'
  const [one, two] = save.readRevisions()
  assert.equal(one.state.messages[0].swipes[0], text)
  one.state.messages[0].custom['old-chat'] = ''
  assert.equal(two.state.messages[0].custom['old-chat'], text)
  const h = await harness(t)
  await h.run({}, { archive })
  assert.equal(h.states.length, 3)
  for (const state of h.states) assert.equal(state.messages[0].custom['new-chat'], text.replace('old-chat/old-session', 'new-chat/new-session'))
})

test('插图索引复用相同前缀，改写玩家消息、切换候选和精修分支与逐局计算一致', () => {
  const current = { id: 'old', messages: [
    { role: 'assistant', turn: 1, text: '开场' }, { role: 'user', turn: 2, text: '继续' },
    { role: 'assistant', turn: 2, text: '第二轮', swipeId: 1, swipes: ['a', 'b'] },
    { role: 'assistant', turn: 3, text: '第三轮' }
  ] }
  for (const change of [
    rows => { rows[1].text = '改写' }, rows => { rows[2].swipes[1] = '替换' },
    rows => { rows[2].swipeId = 0 }, rows => { rows[2].polishedFrom = '精修' },
    rows => { rows[0].sourceText = '原文' }, rows => { rows.pop() }
  ]) {
    const branch = structuredClone(current)
    change(branch.messages)
    const pluginKeys = new Map()
    const result = sceneSaveKeyMap([current], 'new', { pluginKeys })
    sceneSaveKeyMap([branch], 'new', { result, indexedChat: current })
    assert.deepEqual(result, sceneSaveKeyMap([current, branch], 'new'))
    assert.equal(pluginKeys.size, 3)
    assert.equal(pluginKeys.get('2\u0000' + computeSceneTarget(current, 2).key), computeSceneTarget({ ...current, id: 'new' }, 2).key)
  }
})
