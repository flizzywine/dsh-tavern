import assert from 'node:assert/strict'
import test from 'node:test'
import { initializationFixture } from './fixtures/conversation-initialization.mjs'

import { legacySeedMessages } from './fixtures/legacy-seed-messages.mjs'

const messages = session => session.events.filter(event => event.type === 'assistant/message' && event.data?.message?.source?.model === 'character-card')

const seedMessages = session => session.events.filter(event => {
  const source = event.type === 'assistant/message' ? event.data?.message?.source : event.data?.source
  return source?.form === 'synthetic-trajectory' || source?.model === 'synthetic-trajectory'
})

test('新开局写入人物卡开场且不添加占位对话', async () => {
  const h = initializationFixture()
  await h.make().start(h.input)
  const session = h.session()
  assert.deepEqual(seedMessages(session), [])
  assert.equal(messages(session).length, 1)
})

test('恢复带半段旧占位对话的开局时直接接上人物卡开场', async () => {
  const h = initializationFixture()
  const session = h.session()
  const [first] = legacySeedMessages(session.id)
  session.append('user/message', first, { surfaceOp: 'append' })
  await h.make().start(h.input)
  assert.deepEqual(seedMessages(session).map(event => event.data.id), [first.id])
  assert.equal(messages(session).length, 1)
})

test('新局默认少量候选，修改开局默认只影响之后创建的对局', async () => {
  const h = initializationFixture()
  const first = await h.make().start(h.input)
  assert.equal(h.saved.get(first.id).candidateTabs, false)
  h.state.settings.defaultPlaySettings = { candidateTabs: true }
  const next = await h.make().start({ ...h.input, sessionId: 'next-candidates' })
  assert.equal(h.saved.get(next.id).candidateTabs, true)
  const reopened = await h.make().start(h.input)
  assert.equal(h.saved.get(reopened.id).candidateTabs, false)
})

test('删除默认模型渠道后仍可创建游玩对话和卡片工作台', async () => {
  const h = initializationFixture()
  h.state.settings.defaultForegroundModel = { provider: 'deleted', model: 'chat' }
  h.state.failures.selectModel = () => {
    throw Object.assign(new Error('no adapter registered for provider "deleted"'), { code: 'NO_ADAPTER' })
  }
  const initializer = h.make()
  const story = await initializer.start(h.input)
  assert.equal(story.nativeOpeningAppended, true)
  assert.equal(messages(h.session()).length, 1)
  const workbench = await initializer.start({ ...h.input, sessionId: 'workbench', mode: 'card' })
  assert.equal(workbench.nativeOpeningAppended, true)
  assert.equal(h.session('workbench').selectedModel, undefined)

  h.state.failures.selectModel = () => { throw new Error('unexpected selection error') }
  await assert.rejects(initializer.start({ ...h.input, sessionId: 'other-error' }), /unexpected selection error/)
  assert.equal(await h.registry.resolve('other-error'), undefined)
})

test('新游戏不写入旧偏好字段，恢复含旧偏好字段的存档时安全保留且不报错', async () => {
  const h = initializationFixture()
  const first = await h.make().start(h.input)
  assert.equal(h.saved.get(first.id).messages.find(row => row.role === 'assistant').stagePageVersion, 2)
  assert.equal(Object.hasOwn(first, 'userProfileEnabled'), false)
  assert.equal(Object.hasOwn(first, 'userProfileContextSnapshot'), false)
  Object.assign(h.saved.get(first.id), { userProfileEnabled: true, userProfileRevision: 2, userProfileContextSnapshot: '偏好慢热但持续推进。' })
  const existing = await h.make().start(h.input)
  assert.equal(existing.userProfileEnabled, true)
  assert.equal(existing.userProfileRevision, 2)
  assert.equal(existing.userProfileContextSnapshot, '偏好慢热但持续推进。')
  assert.equal(Object.hasOwn(await h.make().start({ ...h.input, sessionId: 'next' }), 'userProfileEnabled'), false)
})

test('新游戏复制全局 Skill 开关，本局调整和后续全局修改互不覆盖', async () => {
  const h = initializationFixture()
  h.state.settings.defaultDisabledWritingSkills = ['writing-a']
  const first = await h.make().start(h.input)
  assert.deepEqual(first.disabledWritingSkills, ['writing-a'])
  h.state.settings.defaultDisabledWritingSkills.push('writing-b')
  assert.deepEqual((await h.make().start(h.input)).disabledWritingSkills, ['writing-a'])
  const local = h.saved.get(first.id)
  local.disabledWritingSkills = []
  assert.deepEqual((await h.make().start(h.input)).disabledWritingSkills, [])
  const next = await h.make().start({ ...h.input, sessionId: 'next-skills' })
  assert.deepEqual(next.disabledWritingSkills, ['writing-a', 'writing-b'])
  const card = await h.make().start({ ...h.input, sessionId: 'card-skills', mode: 'card', cardPath: '' })
  assert.deepEqual(card.disabledWritingSkills, [])
})

test('the host creation callback runs only for a newly published play chat', async () => {
  const created = []
  const h = initializationFixture({ onChatCreated: info => created.push(info) })
  const first = await h.make().start(h.input)
  assert.deepEqual(created, [{ sessionId: h.input.sessionId, chatId: first.id }])

  await h.make().start(h.input)
  assert.equal(created.length, 1, 'reopening the same chat is not a creation')

  await h.make().prepareImport({ ...h.input, sessionId: 'import' })
  assert.equal(created.length, 1, 'preparing an import draft is not a creation')

  await h.make().start({ ...h.input, sessionId: 'workbench', mode: 'card', cardPath: '' })
  assert.equal(created.length, 1, 'the character workbench is not a play chat creation')

  const second = await h.make().start({ ...h.input, sessionId: 'second' })
  assert.deepEqual(created[1], { sessionId: 'second', chatId: second.id })
  assert.equal(created.length, 2)
})

test('恢复时已有后续消息的会话不补写 turn1 合成开场白', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 2 } },
    { seq: 1, type: 'step/start', data: { turn: 2, step: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'later-user', role: 'user', content: [{ type: 'text', text: '已有玩家输入' }], source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { turn: 2, step: 1, message: { id: 'later-reply', role: 'assistant', content: [{ type: 'text', text: '已有回复' }], source: { kind: 'model', provider: 'x', model: 'y' } } } },
    { seq: 4, type: 'step/end', data: { turn: 2, step: 1 } },
    { seq: 5, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }
  ]
  const before = structuredClone(session.events)
  const reopened = await h.make().ensureOpening(chat.sessionId)
  assert.equal(reopened.id, chat.id)
  assert.deepEqual(session.events.map(event => [event.type, event.data?.turn]), before.map(event => [event.type, event.data?.turn]))
  assert.equal(session.events.some(event => event.type === 'assistant/message' && event.data?.turn === 1), false)
})

test('恢复时已关闭 turn1 的空轨道不再补写开场白', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
  ]
  await h.make().ensureOpening(chat.sessionId)
  assert.deepEqual(session.events.map(event => event.type), ['turn/start', 'turn/end'])
})

test('恢复时仅有未结束的 turn1 框架仍补写开场白', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'step/start', data: { turn: 1, step: 1 } }
  ]
  await h.make().ensureOpening(chat.sessionId)
  const events = session.events.filter(event => event.type !== 'session/end-seed')
  assert.deepEqual(events.map(event => event.type), [
    'turn/start', 'step/start', 'assistant/message', 'step/end', 'turn/end'
  ])
  const opening = events.find(event => event.type === 'assistant/message')
  assert.equal(opening.data.turn, 1)
  assert.equal(opening.data.message.source.model, 'character-card')
  assert.equal(opening.data.message.content[0].text, '玩家，你好。')
})

test('恢复时只有内部前缀不算已有对话，补写开场后再次打开不重复', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 2, type: 'user/message', data: {
      id: 'tavern-session-prefix:' + chat.sessionId, role: 'user', content: [],
      source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:session-context', text: '固定背景' }] }
    } }
  ]
  const reopened = await h.make().ensureOpening(chat.sessionId)
  assert.equal(reopened.id, chat.id)
  assert.equal(messages(session).length, 1)
  await h.make().ensureOpening(chat.sessionId)
  assert.equal(messages(session).length, 1)
})

test('恢复时 turn1 的 step1 已关闭不再补写开场白', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 2, type: 'step/end', data: { turn: 1, step: 1 } }
  ]
  const before = structuredClone(session.events)
  await h.make().ensureOpening(chat.sessionId)
  assert.deepEqual(session.events, before)
})

test('恢复时 turn1 保留 step2 时不在 step1 上补写开场白', async () => {
  const h = initializationFixture()
  const chat = await h.make().start(h.input)
  const session = h.session()
  session.events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 2, type: 'step/end', data: { turn: 1, step: 1 } },
    { seq: 3, type: 'step/start', data: { turn: 1, step: 2 } }
  ]
  const before = structuredClone(session.events)
  await h.make().ensureOpening(chat.sessionId)
  assert.deepEqual(session.events, before)
})
