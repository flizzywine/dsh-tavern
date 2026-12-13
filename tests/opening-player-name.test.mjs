import test from 'node:test'
import assert from 'node:assert/strict'
import { initializationFixture } from './fixtures/conversation-initialization.mjs'
import { createCardOpeningRuntime } from '../tavern-plugin/lib/domain/card-opening-runtime.js'
import { createStartChatRequest } from '../tavern-plugin/src/client/runtime/conversation-lifecycle.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { playerPersonas } from '../tavern-plugin/lib/domain/player-personas.js'

test('默认称呼独立保存，迁入过人设库的旧称呼也能恢复', () => {
  const untouched = presentTavernSettings({}, {})
  assert.deepEqual(untouched.playerPersonas, { items: [], defaultId: '', cardDefaults: {} })
  assert.equal(untouched.defaultPlaySettings.playerName, '你')
  const updated = applyTavernSettingsPatch({}, { defaultPlaySettings: { playerName: '新称呼' } })
  assert.equal(updated.defaultPlaySettings.playerName, '新称呼')
  assert.equal(playerPersonas(updated).items.length, 0)

  const legacy = { playerPersonas: { defaultId: 'builtin:you', items: [{ id: 'legacy:default-name', name: '旧称呼', description: '' }] } }
  const migrated = presentTavernSettings(legacy, {})
  assert.equal(migrated.defaultPlaySettings.playerName, '旧称呼')
  assert.equal(migrated.playerPersonas.defaultId, '')
  const deleted = applyTavernSettingsPatch(legacy, { playerPersona: { action: 'delete', id: 'legacy:default-name' } })
  assert.deepEqual(playerPersonas(deleted), { items: [], defaultId: '', cardDefaults: {} })
  assert.equal(deleted.defaultPlaySettings.playerName, '旧称呼')
})

test('留空时开局请求、开场预览和保存的玩家称呼使用同一个全局默认值', async t => {
  const fixture = initializationFixture()
  fixture.state.settings.defaultPlaySettings = { playerName: '水野涟' }
  const initialization = fixture.make()
  const { getCardOpenings: preview, openingPreparation } = createCardOpeningRuntime({
    readCard: async () => fixture.card,
    readTavernSettings: async () => fixture.state.settings,
    readCardExtensions: async () => ({}),
    worldBooks: { bound: async () => null },
    tavernRemoteAssets: { pinExtensions: async () => ({}) },
    requestPerformance: { stage: (_, run) => run() },
    performanceDiagnostics: { opening() {} },
  })
  t.after(() => openingPreparation.dispose())
  const seeded = new Map()
  const createChat = createStartChatRequest({
    call: async (method, request) => {
      assert.equal(method, 'startChat')
      return { view: await initialization.start({ ...request, cardPath: request.path }) }
    },
    seedView: (sessionId, view) => seeded.set(sessionId, view),
  })
  for (const [userName, expected] of [[undefined, '水野涟'], ['  旅人  ', '旅人']]) {
    const { openings, defaultPlayerName } = await preview(fixture.card.path, userName)
    const { view } = await createChat({ card: fixture.card, targetMode: 'story', userName }, expected)
    assert.equal(defaultPlayerName, '水野涟')
    assert.equal(view.macroState.userName, expected)
    assert.equal(view.playerPersona, undefined)
    assert.equal(seeded.get(expected), view)
    assert.equal(openings[0].text, view.messages[0].text)
  }
})

test('开场预览和新存档按本局选择、人物卡绑定、全局默认的顺序使用玩家设定', async t => {
  const fixture = initializationFixture()
  fixture.card.first_mes = '{{user}}，你好。<script>globalThis.ready = true;</script>'
  fixture.state.settings.defaultPlaySettings = { playerName: '访客' }
  function change(action) { fixture.state.settings = applyTavernSettingsPatch(fixture.state.settings, { playerPersona: action }) }
  change({ action: 'save', name: '行商', description: '行脚商人的设定' })
  change({ action: 'save', name: '药师', description: '山中药师的设定' })
  const [merchant, medic] = fixture.state.settings.playerPersonas.items
  change({ action: 'default', id: merchant.id })
  change({ action: 'bind', id: medic.id, cardPath: fixture.card.path })
  const spec = { version: 2, fields: [{ key: 'name', type: 'name', label: '玩家称呼', default: '卡片预设名' }], message: '{name}' }
  const { getCardOpenings, beginOpeningPreparation, openingPreparation } = createCardOpeningRuntime({
    readCard: async () => fixture.card,
    readTavernSettings: async () => fixture.state.settings,
    readCardExtensions: async () => ({ openingSetup: { spec } }),
    worldBooks: { bound: async () => null },
    tavernRemoteAssets: { pinExtensions: async () => ({}) },
    requestPerformance: { stage: (_, run) => run() },
    performanceDiagnostics: { opening() {} },
  })
  t.after(() => openingPreparation.dispose())
  const initialization = fixture.make()
  const requestedName = '本次输入'
  for (const [id, persona, name] of [[undefined, medic, medic.name], [merchant.id, merchant, merchant.name], ['', undefined, requestedName]]) {
    const preview = await getCardOpenings(fixture.card.path, requestedName, undefined, id)
    assert.equal(preview.defaultPlayerName, persona?.name || '访客')
    assert.match(preview.openings[0].text, new RegExp(name))
    const [field] = preview.openings[0].setup.fields
    assert.equal(field.default, persona?.name || '卡片预设名')
    assert.equal(field.locked, persona ? true : undefined)
    assert.ok(preview.preparationId)
    const preparation = openingPreparation.resolve(preview.preparationId, fixture.card.path, 'primary')
    const chat = await initialization.start({ ...fixture.input, sessionId: name, userName: requestedName, playerPersonaId: id, preparation })
    assert.equal(chat.macroState.userName, name)
    assert.deepEqual(chat.playerPersona, persona)
  }
  const renamedPath = 'cards/renamed.json'
  change({ action: 'moveCardBinding', cardPath: fixture.card.path, nextCardPath: renamedPath })
  assert.deepEqual(fixture.state.settings.playerPersonas.cardDefaults, { [renamedPath]: medic.id })
  change({ action: 'delete', id: medic.id })
  assert.deepEqual(fixture.state.settings.playerPersonas.cardDefaults, {})
  const globalPreview = await getCardOpenings(fixture.card.path, requestedName)
  assert.equal(globalPreview.defaultPlayerName, merchant.name)
  assert.match(globalPreview.openings[0].text, new RegExp(merchant.name))
  const draft = await beginOpeningPreparation(fixture.card.path, { userName: requestedName, brief: false })
  assert.equal(draft.runtime.context.playerName, merchant.name)
  const preparation = openingPreparation.resolve(draft.id, fixture.card.path, 'primary')
  const chat = await initialization.start({ ...fixture.input, sessionId: 'global', userName: requestedName, preparation })
  assert.equal(chat.macroState.userName, merchant.name)
  assert.deepEqual(chat.playerPersona, merchant)
  change({ action: 'default', id: '' })
  assert.equal((await getCardOpenings(fixture.card.path)).defaultPlayerName, '访客')
  const reopened = await initialization.start({ ...fixture.input, sessionId: medic.name })
  assert.deepEqual(reopened.playerPersona, medic, '存档可以继续使用已删除的设定')
})

test('局中修改玩家称呼重写开场白时，在持久化前后调用 beforePlayerNameEdit 迁移媒体绑定', async () => {
  const { createSessionOpeningChanges } = await import('../tavern-plugin/lib/domain/session-opening.js')
  let chat = {
    id: 'chat-rename-1',
    sessionId: 'rename-media-1',
    cardPath: 'cards/one.json',
    cardName: '测试角色',
    mode: 'story',
    requestMode: 'sillytavern',
    macroState: { local: {}, global: {}, userName: '旅人' },
    openingText: '旅人推开了酒馆的门。',
    messages: [{
      id: 'm0',
      role: 'assistant',
      greeting: true,
      sourceText: '{{user}}推开了酒馆的门。',
      projectionText: '旅人推开了酒馆的门。',
      text: '旅人推开了酒馆的门。',
    }],
  }
  const events = []
  const opening = createSessionOpeningChanges({
    chats: {
      resolve: async () => structuredClone(chat),
      update: async (_id, mutate) => {
        const draft = structuredClone(chat)
        await mutate(draft)
        chat = draft
        return structuredClone(chat)
      },
    },
    cards: { extensions: async () => ({}) },
    snapshots: {},
    native: { wait: async () => null, assertReplacementAllowed() {}, flush: async () => {} },
    scriptContinuity: { transition: ({ state }) => ({ state }) },
    serialize: (_id, work) => work(),
    beforePlayerNameEdit: async sessionId => {
      events.push(['capture', sessionId, chat.messages[0].text])
      return async () => {
        events.push(['apply', sessionId, chat.messages[0].text])
      }
    },
  })
  await opening.setPlayerName('rename-media-1', '白鸦')
  assert.deepEqual(events, [
    ['capture', 'rename-media-1', '旅人推开了酒馆的门。'],
    ['apply', 'rename-media-1', '白鸦推开了酒馆的门。'],
  ])
})
