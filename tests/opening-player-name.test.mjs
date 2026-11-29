import test from 'node:test'
import assert from 'node:assert/strict'
import { initializationFixture } from './fixtures/conversation-initialization.mjs'
import { createCardOpeningRuntime } from '../tavern-plugin/lib/domain/card-opening-runtime.js'
import { createStartChatRequest } from '../tavern-plugin/src/client/runtime/conversation-lifecycle.js'
import { applyTavernSettingsPatch } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { BUILTIN_PLAYER_PERSONA, playerPersonas } from '../tavern-plugin/lib/domain/player-personas.js'

test('内置人设「你」默认可选，旧默认称呼迁入人设库', () => {
  assert.deepEqual(playerPersonas({}), { items: [BUILTIN_PLAYER_PERSONA], defaultId: BUILTIN_PLAYER_PERSONA.id, cardDefaults: {} })
  const legacy = { defaultPlaySettings: { playerName: '旧称呼', candidateTabs: false } }
  const migrated = playerPersonas(legacy)
  const old = migrated.items.find(item => item.id === migrated.defaultId)
  assert.equal(old.name, '旧称呼')
  assert.equal(old.description, '')
  const chosen = { id: 'chosen', name: '行商', description: '游走各地的商人' }
  const kept = playerPersonas({ ...legacy, playerPersonas: { items: [chosen], defaultId: chosen.id } })
  assert.equal(kept.defaultId, chosen.id)
  assert.ok(kept.items.some(item => item.id === old.id))
  const settings = applyTavernSettingsPatch(legacy, { playerPersona: { action: 'default', id: BUILTIN_PLAYER_PERSONA.id } })
  assert.equal(settings.defaultPlaySettings.playerName, undefined)
  assert.equal(playerPersonas(settings).defaultId, BUILTIN_PLAYER_PERSONA.id)
  assert.ok(playerPersonas(settings).items.some(item => item.id === old.id))
  assert.throws(() => applyTavernSettingsPatch(settings, { playerPersona: { action: 'delete', id: BUILTIN_PLAYER_PERSONA.id } }), /内置空白人设/)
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
  const { getCardOpenings, openingPreparation } = createCardOpeningRuntime({
    readCard: async () => fixture.card,
    readTavernSettings: async () => fixture.state.settings,
    readCardExtensions: async () => ({}),
    worldBooks: { bound: async () => null },
    tavernRemoteAssets: { pinExtensions: async () => ({}) },
    requestPerformance: { stage: (_, run) => run() },
    performanceDiagnostics: { opening() {} },
  })
  t.after(() => openingPreparation.dispose())
  const initialization = fixture.make()
  for (const [id, persona, name] of [[undefined, medic, medic.name], [merchant.id, merchant, merchant.name], ['', BUILTIN_PLAYER_PERSONA, '你']]) {
    const preview = await getCardOpenings(fixture.card.path, undefined, undefined, id)
    assert.equal(preview.defaultPlayerName, name)
    assert.match(preview.openings[0].text, new RegExp(name))
    assert.ok(preview.preparationId)
    const preparation = openingPreparation.resolve(preview.preparationId, fixture.card.path, 'primary')
    const chat = await initialization.start({ ...fixture.input, sessionId: name, userName: '', playerPersonaId: id, preparation })
    assert.equal(chat.macroState.userName, name)
    assert.deepEqual(chat.playerPersona, persona)
  }
  const renamedPath = 'cards/renamed.json'
  change({ action: 'moveCardBinding', cardPath: fixture.card.path, nextCardPath: renamedPath })
  assert.deepEqual(fixture.state.settings.playerPersonas.cardDefaults, { [renamedPath]: medic.id })
  change({ action: 'delete', id: medic.id })
  assert.deepEqual(fixture.state.settings.playerPersonas.cardDefaults, {})
  assert.equal((await getCardOpenings(fixture.card.path)).defaultPlayerName, merchant.name)
  const reopened = await initialization.start({ ...fixture.input, sessionId: medic.name })
  assert.deepEqual(reopened.playerPersona, medic, '存档可以继续使用已删除的设定')
})
