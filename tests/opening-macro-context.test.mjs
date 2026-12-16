import assert from 'node:assert/strict'
import test from 'node:test'
import { projectCardOpeningPreviews } from '../tavern-plugin/lib/domain/card-opening-previews.js'
import { projectCardPageOpening } from '../tavern-plugin/lib/domain/card-page-opening.js'
import { createOpeningPreparation } from '../tavern-plugin/lib/domain/opening-preparation.js'
import { sessionOpeningDescriptor } from '../tavern-plugin/lib/domain/session-opening.js'
import { initializationFixture } from './fixtures/conversation-initialization.mjs'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'

const playerPersona = { id: 'p', name: '小林', description: '{{user}}是{{char}}的邻居' }
const source = '{{description}}|{{personality}}|{{scenario}}|{{mesExamplesRaw}}|{{charPrompt}}|{{charJailbreak}}|{{persona}}|{{roll::1d1}}'
const expected = '固定描述|固定性格|固定场景|固定示例|逐轮系统|逐轮后置|小林是测试角色的邻居|'

test('普通预览和舞台开局页使用同一卡片和玩家设定，不执行骰子或改写候选', async () => {
  const { card } = initializationFixture()
  card.first_mes = source
  card.extensions = { dsh_tavern: { pages: [{ id: 'choose', opening: true }] } }
  const options = { userName: playerPersona.name, playerPersona }
  const preview = await projectCardOpeningPreviews({ card, ...options })
  const page = projectCardPageOpening(card, { page: 'choose', ...options })
  assert.equal(preview.openings[0].text, expected + '{{roll::1d1}}')
  assert.equal(page.openings[0].text, preview.openings[0].text)
  assert.equal(card.first_mes, source)
})

test('开场提交使用准备时选定的设定，保留可编辑源及原始候选，脚本模式一致', async () => {
  const h = initializationFixture()
  h.card.first_mes = source
  h.state.script = { title: '剧本', chunks: [{ text: '开局' }] }
  h.state.extensions.mvuResources = [{ enabled: true }]
  const chat = await h.make().start({ ...h.input, preparation: { playerPersona } })
  assert.equal(chat.mode, 'script')
  assert.equal(chat.openingText, expected + '1')
  assert.equal(chat.messages[0].sourceText, source)
  assert.equal(chat.messages[0].projectionText, expected + '1')
  assert.equal(chat.messages[0].swipes[0], source)
  assert.equal(sessionOpeningDescriptor(chat, h.card).swipes[0], source)
})

test('准备页脚本初始化和后续刷新使用草稿的玩家设定且保留原始候选', async t => {
  const { card } = initializationFixture()
  card.first_mes = source
  const preparation = createOpeningPreparation({ readCard: async () => card, worldBooks: { bound: async () => null } })
  t.after(() => preparation.dispose())
  const draft = await preparation.create(card.path, { runtime: true, userName: playerPersona.name, playerPersona })
  assert.equal(draft.runtime.context.character.description, card.description)
  assert.equal(draft.runtime.context.personaDescription, '小林是测试角色的邻居')
  assert.equal(preparation.get(draft.id).runtime.context.personaDescription, '小林是测试角色的邻居')
  assert.equal(preparation.resolve(draft.id, card.path, 'primary').openingMessages.primary, source)
})

test('重选开场使用存档中的玩家设定和卡片，选回当前项时不重复提交', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    cardOverrides: { name: '测试角色', description: '固定描述', alternate_greetings: ['{{description}}|{{persona}}'] }
  })
  t.after(() => h.dispose())
  const initialization = h.open()
  const chat = await initialization.start({ ...h.input, preparation: { playerPersona } })
  const switched = await initialization.switchOpening(chat.sessionId, { swipeId: 1, expectedLifecycleRevision: 0 })
  const saved = await initialization.ensureOpening(chat.sessionId)
  assert.equal(saved.openingText, '固定描述|小林是测试角色的邻居')
  assert.equal(saved.messages[0].sourceText, '{{description}}|{{persona}}')
  const again = await initialization.switchOpening(chat.sessionId, { swipeId: 1, expectedOpeningVersion: switched.openingVersion })
  assert.deepEqual(again, switched)
})
