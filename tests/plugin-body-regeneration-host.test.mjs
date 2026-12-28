import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { captureBodyRegenerationSource } from '../tavern-plugin/lib/domain/body-regeneration-materials.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { legacyMessageUid } from '../tavern-plugin/lib/domain/message-uid.js'
import { appendSessionEvent } from '../tavern-plugin/lib/domain/session-events.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { registerRunningUserPlugin } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { Session } from './fixtures/dsh-session-host.mjs'

test('插件正文重生成经过原生 MVU 存档和宿主入口', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-plugin-regen-'))
  const previousHome = process.env.DSH_HOME, previousFetch = globalThis.fetch
  let host, native, store, removeGenerator, removeIdentity
  process.env.DSH_HOME = home
  t.after(async () => {
    removeGenerator?.()
    removeIdentity?.()
    await host?.dispose()
    await native?.fiber.dispose()
    store?.closeAll()
    globalThis.fetch = previousFetch
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  })

  const dataRoot = join(home, 'profile-data', 'tavern', 'data')
  const cases = ['new', 'old', 'retry', 'text-change', 'uid-change', 'legacy-mvu']
  await createProfileDataStore({ dataRoot }).writeJson('sessions.json', Object.fromEntries(cases.map(id => [id, id])))
  store = createChatJournalStore({ dataRoot, newConversations: true })
  const chats = createChatPersistence({ store })
  const { createPluginHost } = await import('./fixtures/plugin-host.mjs')
  const { Context } = await import('@deepseek-ai/cordis')
  const jsonl = await import('@deepseek-ai/dsh-session-persistence-jsonl')
  const { SessionQueryEngine } = await import('@deepseek-ai/dsh-session-query')
  native = new Context()
  await native.plugin(jsonl.apply ? jsonl : jsonl.default, { root: join(home, 'sessions'), compression: 'none' }).await()
  host = await createPluginHost({ config: { stage: false }, provide: {
    sessionPersistence: native.sessionPersistence, sessionQuery: new SessionQueryEngine(native)
  } })
  const _sessionPatchPage = '1'.repeat(32)
  await host.rpc('confirmSessionPatch', { _sessionPatchPage, protocol: 1, installed: true })
  const { card } = await host.rpc('importCard', { payload: { name: 'regen.json', text: JSON.stringify({
    name: '测试角色',
    character_book: { name: '变量世界书', entries: [{
      id: 1, enabled: true, constant: true, content: 'WORLD_STATE={{get_message_variable::stat_data.gold}}'
    }] }
  }) } })
  const sessions = host.services.get('sessions')
  sessions.flush = async () => {}

  const owner = 'regen-fixture'
  removeIdentity = registerRunningUserPlugin(owner, { folder: owner, runtimeName: owner, origin: 'global', bound: false, cardIds: [] })
  const tavern = Object.assign(Object.create(host.services.get('tavern')), { ctx: { fiber: { name: owner } } })
  let generate
  removeGenerator = tavern.bodyGenerator({ name: 'body', generate: args => generate(args) })
  await tavern.bodyGenerationDefaults({ name: 'body', mode: 'plugin-direct' })

  async function seed(id, { existingUid } = {}) {
    const timeline = createStoryTimeline()
    const before = await chats.write(timeline.apply({ chat: {
      id, sessionId: id, mode: 'story', cardPath: card.path, cardName: '测试角色', messages: [],
      mvu: { enabled: true, owner: 'official' }, settleStatus: 'done'
    }, intent: { kind: 'ensure' } }).chat)
    const begun = timeline.apply({ chat: before, intent: { kind: 'body.begin', turn: 2, userText: '继续' } })
    const input = { role: 'user', text: '继续', sourceText: '继续', native: true, variables: [{ hp: 10 }] }
    if (existingUid) input.messageUid = existingUid
    begun.chat.messages.push({ ...input, placeholder: true })
    const operationId = begun.value.operationId
    begun.chat.foregroundFrames = { [operationId]: {
      kind: 'foreground', chatId: id, turn: 2, operationId, branchId: before.timeline.branchId,
      userInput: { sourceText: input.text, projectedText: input.text }, contributions: [],
      source: captureBodyRegenerationSource({ chat: begun.chat, card: { name: '测试角色' } })
    } }
    const prepared = await chats.write(begun.chat)
    const operation = prepared.timeline.operations[operationId]
    const completed = timeline.complete({ chat: prepared, operationId: operation.id, basedOn: operation.basedOn,
      outcome: { status: 'success' }, apply(chat) {
        chat.messages = [input, { role: 'assistant', turn: 2, native: true, text: '旧正文', sourceText: '旧正文', variables: [{ hp: 9 }] }]
      }
    })
    completed.chat.timeline.operations[operation.id].background.phase = 'completed'
    const saved = await chats.write(completed.chat)
    assert.equal(saved.messages[0].messageUid, existingUid)
    const session = Session.create(id)
    appendSessionEvent(session, 'user/message', { id: 'input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: input.text }] }, { surfaceOp: 'append' })
    appendSessionEvent(session, 'assistant/message', { turn: 2, step: 1, message: { id: 'body', role: 'assistant',
      source: { kind: 'model', provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: '旧正文' }] } }, { surfaceOp: 'append', sourceEventSeqs: [] })
    sessions.set(id, session)
    host.services.get('agents').set(id, { session, phase: { kind: 'idle', lastTurn: 2 },
      followup() { throw new Error('意外进入原生正文生成') } })
    return saved
  }

  await t.test('旧原生候选的 MVU 状态和世界书在插件 generate 与失败重试前重建', async () => {
    const id = 'legacy-mvu'
    await seed(id, { existingUid: 'legacy-mvu-input' })
    const prior = { stat_data: { gold: 10 }, schema: {} }
    const old = { stat_data: { gold: 20 }, schema: {} }
    await chats.update(id, current => {
      const [input, reply] = current.messages
      input.variables = [prior]
      reply.variables = [old, old]
      reply.swipes = ['第一版', '旧正文']
      reply.swipeId = 1
      const frame = Object.values(current.foregroundFrames)[0]
      frame.source.regenerationMaterials.generationState.messageVariables = old
      frame.source.regenerationMaterials.worldbookEntries = [{ ref: 'old', text: 'WORLD_STATE=20' }]
      current.regeneratedDshTurns = { '2': 3 }
      return current
    })
    let calls = 0
    generate = async ({ materials }) => {
      assert.equal(materials.input.raw, calls === 0 ? '继续' : '改过的输入')
      assert.deepEqual(materials.state.messageVariables?.stat_data, prior.stat_data)
      assert.match(JSON.stringify(materials.context), /WORLD_STATE=10/)
      assert.doesNotMatch(JSON.stringify(materials.context), /WORLD_STATE=20/)
      if (++calls === 1) throw new Error('重试探针')
      return { text: '基于目标前状态的插件正文' }
    }
    await assert.rejects(regenerateTurn(id), /重试探针/)
    await chats.update(id, current => {
      current.messages[0].text = '改过的输入'
      current.messages[0].bodyEdit = { role: 'user' }
      return current
    })
    await host.rpc('regenBody', { sessionId: id, _sessionPatchPage })
    const reply = (await chats.read(id)).messages.at(-1)
    assert.equal(calls, 2)
    assert.equal(reply.swipeId, 2)
    assert.deepEqual(reply.variables.map(v => v.stat_data), [old.stat_data, old.stat_data, prior.stat_data])
  })

  async function regenerateTurn(gameId) {
    const { turn, textVersion } = await tavern.getTurnState({ gameId })
    return tavern.regenerateTurn({ gameId, turn, textVersion })
  }

  async function visibleStory(sessionId) {
    const { storyTranscript } = await host.rpc('getStoryTranscript', { sessionId })
    return storyTranscript.messages.map(({ message }) => message.text)
  }

  for (const [id, existingUid] of [['new', undefined], ['old', 'legacy-existing']]) {
    await t.test(`${id} save regenerates through the plugin API`, async () => {
      const before = await seed(id, { existingUid })
      let calls = 0
      generate = async ({ materials }) => {
        assert.equal(materials.reason, 'regenerate')
        const prepared = await chats.read(id)
        assert.equal(prepared.messages[0].messageUid, legacyMessageUid(before.messages[0], 0))
        assert.equal(prepared.messages.at(-1).regenerationDiscarded, true)
        assert.equal(prepared.messages.at(-1).text, '')
        calls++
        return { text: '插件新正文' }
      }
      const { turn, textVersion } = await regenerateTurn(id)
      assert.equal(turn, 2)
      assert.equal(textVersion, (await tavern.getTurnState({ gameId: id })).textVersion)
      assert.equal((await chats.read(id)).messages.at(-1).text, '插件新正文')
      assert.equal(calls, 1)
    })
  }

  await t.test('失败后用玩家的重新生成入口重试同一轮', async () => {
    await seed('retry', { existingUid: 'retry-input' })
    let calls = 0
    generate = async ({ materials }) => {
      assert.equal(materials.reason, 'regenerate')
      assert.equal(materials.input.text, '继续')
      if (++calls === 1) throw new Error('合成生成失败')
      return { text: '重试的新正文' }
    }
    await assert.rejects(regenerateTurn('retry'), /合成生成失败/)
    const failed = await chats.read('retry')
    assert.deepEqual(failed.messages.map(row => row.text), ['继续'])
    assert.deepEqual(await visibleStory('retry'), ['继续'])
    assert.equal(failed.failedRegenerationTarget.assistant.text, '旧正文')
    assert.equal(failed.regenInProgress, undefined)
    await host.rpc('regenBody', { sessionId: 'retry', _sessionPatchPage })
    const retried = await chats.read('retry')
    assert.deepEqual(retried.messages.map(row => row.text), ['继续', '重试的新正文'])
    assert.deepEqual(await visibleStory('retry'), ['继续', '重试的新正文'])
    assert.equal(retried.messages.at(-1).turn, 2)
    assert.equal(retried.failedRegenerationTarget, undefined)
    assert.equal(calls, 2)
  })

  await t.test('a text edit saved while the candidate runs is kept in the commit', async () => {
    await seed('text-change', { existingUid: 'initial-input' })
    generate = async () => {
      await chats.update('text-change', current => {
        current.messages[0].text = '并发编辑后的输入'
        return current
      })
      return { text: '新候选正文' }
    }
    await regenerateTurn('text-change')
    const current = await chats.read('text-change')
    assert.deepEqual(current.messages.map(row => row.text), ['并发编辑后的输入', '新候选正文'])
    assert.equal(current.regenInProgress, undefined)
  })

  await t.test('a row identity change is still rejected during generation', async () => {
    await seed('uid-change', { existingUid: 'initial-input' })
    generate = async () => {
      await chats.update('uid-change', current => {
        current.messages[0].messageUid = 'replacement-input'
        return current
      })
      return { text: '不得提交的候选' }
    }
    await assert.rejects(regenerateTurn('uid-change'), { code: 'TAVERN_PLUGIN_STALE_VERSION', message: '重新生成期间历史消息已经变化' })
    const current = await chats.read('uid-change')
    assert.equal(current.messages.length, 1)
    assert.equal(current.messages[0].messageUid, 'replacement-input')
    assert.equal(current.regenInProgress, undefined)
  })
})
