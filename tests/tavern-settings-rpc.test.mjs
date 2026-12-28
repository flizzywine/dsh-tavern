import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {createSettingsHandlers} from '../tavern-plugin/lib/rpc/settings.js'
import { createModelSlotRuntime } from '../tavern-plugin/lib/domain/model-slot-runtime.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { mkdtemp } from './helpers/temp-directory.mjs'

function harness({settingsDelay = 0} = {}){
  let reads = 0, catalogCalls = 0
  const deps = {
    readTavernSettings: async () => { reads++; if (settingsDelay) await new Promise(r => setTimeout(r, settingsDelay)); return { playerName: '你' } },
    slotDeclarations: async () => [],
    scoringCatalog: () => ({ weights: [] }),
    tavernModelCatalog: async () => { catalogCalls++; return [{ provider: 'p1', providerName: 'P1', models: [{ id: 'm1', name: 'M1' }] }] },
    pluginApi: { bodyGenerators: { list: async () => [] } },
    presentSystemPrompts: () => ({})
  }
  return { handlers: createSettingsHandlers(deps), reads: () => reads, catalogCalls: () => catalogCalls }
}

test('模型槽按插件注册生命周期解析和验证会话选项', async () => {
  const background = { provider: 'background', model: 'model' }
  const validated = []
  const runtime = createModelSlotRuntime({
    readTavernSettings: async () => ({}),
    backgroundConfigForSession: async () => ({ backgroundModelSelection: background }),
    modelSelection: () => ({ provider: 'foreground', model: 'model' }),
    llm: { resolveCallConfig: async selection => validated.push(selection) }
  })
  const remove = runtime.modelSlots.register('test', {
    rows: () => [{ modId: 'mod', id: 'text', fallback: 'background' }, { modId: 'mod', id: 'roll', kind: 'scoring' }],
    scoring: () => ({ provider: 'scoring', model: 'model' })
  })
  assert.deepEqual(await runtime.resolveSlot('mod', 'text', 'game'), background)
  await runtime.checkSlotSelection({ modId: 'mod', slotId: 'text', selection: { ...background, reasoningEffort: null } })
  assert.deepEqual(validated, [background])
  await assert.rejects(runtime.checkSlotSelection({ modId: 'mod', slotId: 'roll', selection: background }), /请选择已配置/)
  assert.deepEqual(runtime.scoringCatalog(), [{ provider: 'scoring', model: 'model' }])
  remove()
  await assert.rejects(runtime.resolveSlot('mod', 'text', 'game'), /模型槽未启用/)
  assert.deepEqual(runtime.scoringCatalog(), [])
})

test('同时到达的设置读取只读一次，返回各自独立的对象', async () => {
  const h = harness({ settingsDelay: 10 })
  const [a, b, c] = await Promise.all([h.handlers.getTavernSettings({}), h.handlers.getTavernSettings({}), h.handlers.getTavernSettings({})])
  assert.equal(h.reads(), 1, '并发读取合并成一次')
  assert.equal(h.catalogCalls(), 1)
  assert.deepEqual(a, b)
  a.settings.playerName = '改动'
  assert.equal(b.settings.playerName, '你', '返回的是副本，互不影响')
  await h.handlers.getTavernSettings({})
  assert.equal(h.reads(), 2, '请求结束后下一次读取重新读盘')
})

test('模型选择器只取目录，不读整份设置', async () => {
  const h = harness()
  assert.deepEqual(await h.handlers.getTavernModelCatalog(), { modelCatalog: [{ provider: 'p1', providerName: 'P1', models: [{ id: 'm1', name: 'M1' }] }] })
  assert.equal(h.reads(), 0, '取目录不触发设置读盘')
})

test('调试视图读取旧偏好并将两项显示状态保持一致', async () => {
  let document = {}
  const handlers = createSettingsHandlers({ readTavernSettings: async () => presentTavernSettings(document, {}) })
  for (const [old, enabled] of [
    [{}, true],
    [{ hideContextAndReasoning: false, showPlayProcess: false }, true],
    [{ hideContextAndReasoning: true, showPlayProcess: true }, true],
    [{ hideContextAndReasoning: true, showPlayProcess: false }, false],
    [{ hideContextAndReasoning: true }, false],
    [{ showPlayProcess: false }, false],
  ]) {
    document = old
    const { debugViewEnabled, showPlayProcess, hideContextAndReasoning } = await handlers.getDisplayPreferences()
    assert.equal(debugViewEnabled, enabled)
    assert.equal(showPlayProcess, enabled)
    assert.equal(hideContextAndReasoning, !enabled)
  }
  document = applyTavernSettingsPatch(document, { hideContextAndReasoning: false })
  assert.deepEqual(document, { debugViewEnabled: true })
  assert.deepEqual(applyTavernSettingsPatch(document, { debugViewEnabled: false }), { debugViewEnabled: false })
  assert.throws(() => applyTavernSettingsPatch(document, { debugViewEnabled: 'false' }), /调试视图/)
})

test('空设置文件允许启动、读会话、保存错误可见性及重新写入设置', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-empty-settings-'))
  const previousHome = process.env.DSH_HOME
  const previousFetch = globalThis.fetch
  let host
  try {
    process.env.DSH_HOME = home
    const dataRoot = join(home, 'profile-data', 'tavern', 'data')
    const settings = join(dataRoot, 'tavern-settings.json')
    await mkdir(dataRoot, { recursive: true })
    await writeFile(settings, '')
    await writeFile(join(dataRoot, 'sessions.json'), JSON.stringify({ session: 'chat' }))
    const { createChatJournalStore } = await import('../tavern-plugin/lib/domain/chat-journal-store.js')
    const { createChatPersistence } = await import('../tavern-plugin/lib/domain/chat-persistence.js')
    const { createPluginHost } = await import('./fixtures/plugin-host.mjs')
    host = await createPluginHost({ config: { stage: false } })
    const { card } = await host.rpc('importCard', {
      payload: { name: 'fixture.json', text: JSON.stringify({ name: '旅店', first_mes: '欢迎' }) }
    })
    await createChatPersistence({ store: createChatJournalStore({ dataRoot, newConversations: true }) }).write({
      id: 'chat', sessionId: 'session', mode: 'story', cardPath: card.path, title: '保存的故事', messages: []
    })
    host.services.get('sessions').set('session', { events: [], surface: { nodes: [] } })
    const readSession = () => host.rpc('getSession', { sessionId: 'session' })
    assert.equal((await readSession()).view.chatId, 'chat')
    assert.equal(await readFile(settings, 'utf8'), '')

    await writeFile(settings, ' \t\r\n')
    assert.equal((await readSession()).view.chatId, 'chat')
    const { view } = await host.rpc('setAllFailedErrorVisibility', { sessionId: 'session', hidden: true })
    assert.equal(view.chatId, 'chat')
    assert.equal((await host.rpc('getDisplayPreferences', {})).polishEnabled, false)
    const enablePolish = await host.rpc('updateTavernSettings', { patch: { polishEnabled: true } })
    assert.equal(enablePolish.settings.polishPrereview, false)
    assert.equal((await host.rpc('getDisplayPreferences', {})).polishEnabled, true)
    await host.rpc('updateTavernSettings', { patch: { polishPrereview: true } })
    assert.equal((await host.rpc('getTavernSettings', {})).settings.polishPrereview, true)
    await host.rpc('updateTavernSettings', { patch: { polishEnabled: false } })
    assert.equal((await host.rpc('getTavernSettings', {})).settings.polishPrereview, false)
    assert.equal((await host.rpc('getTavernSettings', {})).settings.defaultPlaySettings.candidateTabs, false)
    const saved = await host.rpc('updateTavernSettings', { patch: { defaultPlaySettings: { playerName: '旅客', candidateTabs: true } } })
    assert.equal(saved.settings.defaultPlaySettings.playerName, '旅客')
    assert.equal(saved.settings.defaultPlaySettings.candidateTabs, true)
    const stored = JSON.parse(await readFile(settings, 'utf8'))
    assert.equal(stored.defaultPlaySettings.playerName, '旅客')
    assert.deepEqual((await host.rpc('getPlayerPersonas', {})).playerPersonas, { items: [], defaultId: '', cardDefaults: {} })
    const sessionId = 'session'
    assert.equal((await host.rpc('getConversationBackgroundConfig', { sessionId })).candidateTabs, false, '旧局保留少量候选')
    await host.rpc('setConversationBackgroundConfig', { sessionId, candidateTabs: true })
    assert.equal((await host.rpc('getConversationBackgroundConfig', { sessionId })).candidateTabs, true)
    await host.rpc('updateTavernSettings', { patch: { defaultPlaySettings: { candidateTabs: false } } })
    assert.equal((await host.rpc('getConversationBackgroundConfig', { sessionId })).candidateTabs, true, '开局默认不改本局选择')
  } finally {
    await host?.dispose()
    globalThis.fetch = previousFetch
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('输入框只修改当前游玩会话的前台模型，拒绝未知模型与任务会话', async () => {
  const writes = []
  const handlers = createSettingsHandlers({
    str: v => String(v || ''), groupOfMode: mode => mode === 'story' ? 'play' : 'card',
    chatHeaderForSession: async id => ({ mode: id === 'game' ? 'story' : 'card' }),
    tavernModelCatalog: async () => [{ provider: 'p', models: [{ id: 'm' }] }],
    modelSelection: () => ({ provider: 'p', model: 'old', secret: 'not part of the contract' }),
    llm: { resolveCallConfig: async selection => assert.equal(selection.model, 'm') },
    selectStoryModel: async (...args) => writes.push(args),
    modelSelectionChanged() {},
  })
  assert.deepEqual(await handlers.getStoryModel({ sessionId: 'game' }), { selection: { provider: 'p', model: 'old' } })
  const selection = { provider: 'p', model: 'm' }
  await assert.rejects(handlers.setStoryModel({ ...selection, sessionId: 'task' }), /游玩/)
  await assert.rejects(handlers.setStoryModel({ ...selection, sessionId: 'game', model: 'unknown' }), /模型不可用/)
  await handlers.setStoryModel({ ...selection, sessionId: 'game' })
  assert.deepEqual(writes, [['game', selection]])
})
