import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createBackgroundNativeRuntime } from '../../../../tests/fixtures/background-native-runtime.mjs'
import { pluginMemberId } from '../../../lib/domain/background-members.js'
import { createTavernPluginApi } from '../../../lib/plugin-api.js'
import { apply, name } from '../lib/index.js'

test('导演会话只导入一次故事设定，支持独立模型、流式回复和原生正文召回', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-director-model-'))
  const previousHome = process.env.DSH_HOME
  const originalFetch = globalThis.fetch
  process.env.DSH_HOME = home
  let native, app, releaseIdentity
  const disposers = []
  t.after(async () => {
    try {
      for (const dispose of disposers.reverse()) dispose()
      await app?.dispose()
      await native?.dispose()
    } finally {
      releaseIdentity?.()
      globalThis.fetch = originalFetch
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      await rm(home, { recursive: true, force: true })
    }
  })
  let runtime
  const requests = []
  const finishStream = Promise.withResolvers()
  let nextRecall, nextRead, replyWithRank
  native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    setupHost(ctx) { runtime = ctx },
    beforeModelRequest({ provider, model }) { requests.push({ provider, model }) },
    async *modelResponse(input, count) {
      if (nextRead) {
        nextRead = false
        replyWithRank = true
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'read-rank',
          name: 'tavern_read_variables', arguments: '{"action":"read","path":"/rank"}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (replyWithRank) {
        replyWithRank = false
        const result = JSON.stringify(input.messages.filter(message => message.role === 'tool'))
        assert.match(result, /第 3 轮保存的变量/)
        assert.match(result, /\/rank 为 30/)
        assert.doesNotMatch(result, /\/rank 为 28/)
      }
      if (nextRecall) {
        const args = nextRecall
        nextRecall = undefined
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'recall-' + count,
          name: 'tavern_recall_history', arguments: JSON.stringify(args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: '分析前情。' }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: '分析前情。' } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      yield { type: 'text-delta', index: 1, text: '分段' }
      if (count === 1) await finishStream.promise
      yield { type: 'text-delta', index: 1, text: '到达。' }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: '分段到达。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  const { createPluginHost } = await import('../../../../tests/fixtures/plugin-host.mjs')
  const { createProfileDataStore } = await import('../../../lib/profile-data-store.js')
  const { resolveTavernDataRoot } = await import('../../../lib/domain/tavern-data.js')
  const { registerRunningUserPlugin } = await import('../../../lib/domain/user-plugins.js')
  const gameId = 'scene-parent'
  const background = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const selected = { provider: 'scene-fixture-other', model: 'deepseek-v3.2' }
  const data = createProfileDataStore({ dataRoot: resolveTavernDataRoot() })
  const cardPath = 'cards/beacon.json'
  const entries = [
    { id: 1, enabled: true, constant: true, keys: [], content: '{{char}}只在退潮后点灯。' },
    { id: 2, enabled: false, constant: true, keys: [], content: '已禁用的旧灯塔规则。' },
    { id: 3, enabled: true, constant: false, keys: ['暗门'], content: '需要检索的暗门。' }
  ]
  await data.writeJson('sessions.json', { [gameId]: 'director-game' })
  await data.writeJson('chats/director-game.json', {
    id: 'director-game', sessionId: gameId, mode: 'story', backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
    cardPath, cardName: '沈澜',
    cardDefinitionSnapshot: { name: '沈澜', description: '{{char}}负责看守灯塔，{{user}}是她的搭档。',
      personality: '谨慎，熟悉潮汐。', scenario: '暴风雨即将抵达港口。' },
    playerPersona: { id: 'explorer', description: '{{user}}是港口的信使。' },
    macroState: { userName: '阿遥', local: {}, global: {} },
    openingWorldbookSnapshot: { version: 1, source: { kind: 'card', cardPath }, document: { entries } },
    backgroundModelSelection: background, settleStatus: 'done', messages: [
      { role: 'assistant', turn: 1, text: '旅人在旧桥下拾起青铜钥匙，目标是升到 28 级。' },
      { role: 'assistant', turn: 2, text: '守门人合上了茶馆的窗。' },
      { role: 'assistant', turn: 3, text: '旅人来到钟楼。', variables: [{ stat_data: { rank: 30 }, schema: {} }] }
    ]
  })
  releaseIdentity = registerRunningUserPlugin(name, { folder: name, runtimeName: name, origin: 'global', bound: false, cardIds: [] })
  app = await createPluginHost({ config: { stage: false }, provide: {
    agents: runtime.agents, sessions: runtime.sessions,
    agentPresets: { resolvedRoots: [], async mount() {} },
    llm: {
      listProviders: () => [background, selected].map(({ provider }) => ({ id: provider })),
      async listModels(provider) { return [background, selected].filter(model => model.provider === provider).map(({ model }) => ({ id: model })) }
    }
  } })
  function effect(setup) {
    const dispose = setup()
    disposers.push(dispose)
    return () => {
      const index = disposers.indexOf(dispose)
      if (index >= 0) disposers.splice(index, 1)
      dispose()
    }
  }
  const tavern = Object.assign(Object.create(app.services.get('tavern')), { ctx: { fiber: { name }, effect } })
  const readOpening = tavern.getStorySettingPrefix
  let openingReads = 0
  tavern.getStorySettingPrefix = function (args) { openingReads++; return readOpening.call(this, args) }
  apply({ tavern, effect })
  const call = async (endpoint, args) => (await app.rpc('callPluginHandler', { name: name + '/' + endpoint, args: { gameId, ...args } })).result
  const ask = requestId => call('send', { requestId, question: '从当前剧情继续聊。' })
  await assert.rejects(ask('no-model'), /请先为侧边导演选择模型/)
  assert.equal(requests.length, 0)
  await call('set-model', { selection: background })
  const pending = ask('first')
  let live
  try {
    // Poll until the state is there (a loaded gate needed more than the old 50 × 30 ms).
    for (const end = Date.now() + 15000; Date.now() < end;) {
      live = (await app.rpc('pluginState', { sessionId: gameId, plugin: name, name: 'director-run' })).data
      if (live?.text === '分段') break
      await delay(30)
    }
    assert.equal(live?.text, '分段')
    assert.equal(live.reasoning, '分析前情。')
    assert.ok(live.traceSessionId)
    assert.deepEqual(live.model, background)
  } finally {
    finishStream.resolve()
  }
  const first = await pending
  assert.equal(first.turns.at(-1).reply, '分段到达。')
  assert.equal(first.turns.at(-1).reasoning, '分析前情。')
  assert.ok(first.traceSessionId)
  assert.equal(first.traceSessionId, live.traceSessionId)
  assert.deepEqual(requests.at(-1), background)
  const system = native.requests[0].system.map(block => block.text).join('\n')
  assert.match(system, /<故事设定>\s*<lorebook_constant>\s*沈澜只在退潮后点灯。\s*<\/lorebook_constant>/)
  assert.match(system, /<character_description>\s*沈澜负责看守灯塔，阿遥是她的搭档。/)
  assert.match(system, /<character_personality>\s*谨慎，熟悉潮汐。/)
  assert.match(system, /<opening_scenario>\s*暴风雨即将抵达港口。/)
  assert.match(system, /<player_persona>.*阿遥是港口的信使。.*<\/故事设定>/s)
  assert.doesNotMatch(system, /已禁用的旧灯塔规则|需要检索的暗门|{{char}}|{{user}}/)
  assert.equal(openingReads, 1)
  assert.deepEqual(native.requests[0].tools.map(tool => tool.name).sort(), [
    'get_character_design', 'get_guide', 'remove_character_design', 'save_character_design', 'set_guide', 'tavern_read_variables', 'tavern_recall_history'
  ])
  const readSchema = native.requests[0].tools.find(tool => tool.name === 'tavern_read_variables').parameters
  assert.equal(readSchema.type, 'object')
  assert.equal(readSchema.additionalProperties, false)
  assert.deepEqual(Object.keys(readSchema.properties).sort(), ['action', 'cursor', 'limit', 'path', 'query'])
  assert.deepEqual(readSchema.properties.action.enum, ['list', 'search', 'read'])
  const userEvents = native.traceEvents(first.traceSessionId).filter(event => event.type === 'user/message')
  assert.ok(userEvents.some(event => event.data?.source?.kind === 'user' && event.data?.content?.[0]?.text === '从当前剧情继续聊。'))
  assert.ok(userEvents.some(event => event.data?.source?.kind === 'plugin:dsh-tavern' && event.data?.source?.form === 'task-context'
    && event.data?.content?.[0]?.text?.includes('<本局资料>')))
  await call('set-model', { selection: selected })
  nextRecall = { turn: 1, radius: 0 }
  const lookedUp = await ask('override')
  assert.equal(lookedUp.traceSessionId, first.traceSessionId)
  assert.equal(lookedUp.turns.at(-1).applied, false)
  assert.deepEqual(requests.at(-1), selected)
  const recallMessages = JSON.stringify(native.requests.at(-1).messages.filter(message => message.role === 'tool'))
  assert.equal(native.requests.at(-1).system.map(block => block.text).join('\n'), system)
  assert.equal(openingReads, 1)
  assert.match(recallMessages, /<history_recall>.*<round turn=\\"1\\">.*青铜钥匙.*<\/round>.*<\/history_recall>/)
  assert.doesNotMatch(recallMessages, /守门人合上了茶馆的窗|<round turn=\\"[23]\\">/)

  nextRecall = { query: '青铜钥匙' }
  await ask('search')
  assert.equal(openingReads, 1)
  assert.equal(native.traceEvents(first.traceSessionId).filter(event => event.data?.id?.startsWith('tavern-session-prefix:')).length, 1)
  assert.match(JSON.stringify(native.requests.at(-1).messages), /按相关度命中的轮次.*青铜钥匙.*<\/history_recall>/)

  nextRead = true
  await call('send', { requestId: 'variable-read', question: '现在等级是多少？' })
  assert.equal(replyWithRank, false)

  const reset = await call('reset')
  nextRecall = { turn: 1, radius: 0 }
  const reopened = await call('send', { requestId: 'after-reset', conversationId: reset.conversationId, question: '再查第一轮。' })
  assert.notEqual(reopened.traceSessionId, first.traceSessionId)
  assert.equal(openingReads, 2)
  assert.match(JSON.stringify(native.requests.at(-1).messages), /<round turn=\\"1\\">.*青铜钥匙/)
  await assert.rejects(call('set-model', { selection: null }), /独立模型/)
})

test('导演跨轮复用原生子代理，模型请求使用当前正文，改写和重开切换会话', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  let nextGuide = '接着调查失踪案。\n让同伴根据证据逐步放下戒备。'
  let reply = '可以从信件来源切入。'
  let registerMember
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    async setupHost(root) {
      await root.plugin({ name: 'director-test-host', apply(ctx) {
        ctx.provide('tavern', createTavernPluginApi({}).service)
      } })
      await root.plugin({ name, inject: ['tavern'], apply(ctx) {
        registerMember = input => ctx.tavern.member(input)
      } })
    },
    modelResponse(_input, count) {
      if (nextGuide === undefined) return [{ type: 'text', text: reply }]
      const text = nextGuide
      nextGuide = undefined
      return [{ type: 'tool-call', id: 'guide-' + count, name: 'set_guide', arguments: JSON.stringify({ action: 'replace', items: [text] }) }]
    }
  })
  t.after(() => native.dispose())
  const handlers = new Map()
  const members = new Map()
  const bindings = new Map()
  let state = { turns: [], model: { provider: 'scene-fixture', model: 'fixture-text' } }
  let guide, changeTimeline, turn = 1
  let scene = '旅人读到密信。'
  const gameId = 'scene-parent'
  apply({
    effect: setup => t.after(setup()),
    tavern: {
      capabilities: { guideSource: 1, taskHistoryRecall: 1 },
      member(input) {
        const unregister = registerMember(input)
        assert.equal(typeof unregister, 'function')
        members.set(input.name, input)
        return () => { unregister(); members.delete(input.name) }
      },
      handle(key, handler) { handlers.set(key, handler) },
      guideSource({ text }) { guide = text },
      onTurnSettled() { assert.fail('正文结算后导演应保持静默') },
      onTimelineChanged(listener) { changeTimeline = listener },
      async readGameData() { return structuredClone(state) },
      async saveGameData({ data }) { state = structuredClone(data) },
      async getTurnState() { return { turn, textVersion: `version-${turn}` } },
      async getHistory() { return [{ turn, input: '调查', text: scene }] },
      async publishState() {},
      async runTask(input) {
        const member = members.get(input.member)
        assert.ok(member)
        assert.equal(member.system, undefined)
        assert.equal(member.title, '侧边导演')
        assert.match(input.system, /你是互动小说的侧边导演/)
        assert.equal(input.history, 'conversation')
        assert.deepEqual(input.historyRecall, { turn, textVersion: `version-${turn}` })
        const tools = input.tools.map(({ execute, ...tool }) => tool)
        return native.runBackground({
          sessionId: input.gameId, task: 'plugin', pluginName: name,
          member: pluginMemberId(name, input.member), persistent: true, ownPrefix: true,
          selection: input.selection, onProgress: input.onProgress,
          continueOwnConversation: true, conversationOpening: input.opening,
          resolvePersistentSessionId: async () => bindings.get(input.member) || '',
          onPersistentSessionReady: async id => { bindings.set(input.member, id) },
          system: input.system, taskText: input.prompt, taskContext: input.context, fromUser: input.fromUser, messages: [], tools,
          onToolCall: async ({ name, arguments: args }) => {
            const tool = input.tools.find(tool => tool.name === name)
            assert.ok(tool)
            const result = await tool.execute(typeof args === 'string' ? JSON.parse(args) : args)
            return typeof result === 'string' ? result : JSON.stringify(result)
          },
          acceptWithoutText: input.acceptWithoutText, signal: input.signal
        })
      }
    }
  })
  const ask = (requestId, question) => handlers.get(name + '/send')({ gameId, requestId, question, conversationId: state?.conversationId })
  const firstGuide = nextGuide
  const first = await ask('first', '让密信牵出失踪案，关系发展慢一点。')
  assert.ok(first.traceSessionId)
  assert.equal(first.turns[0].traceSessionId, first.traceSessionId)
  assert.equal(first.turns[0].applied, true)
  assert.match(JSON.stringify(native.requests[0].system), /set_guide/)
  assert.deepEqual(native.requests[0].tools.map(tool => tool.name), ['get_guide', 'set_guide'])
  assert.match(JSON.stringify(native.requests[0].messages), /<本局资料>/)
  assert.equal(await guide({ gameId }), '【侧边导演方向参考（仅作本轮大致走向参考；具体场景衔接、节奏、台词、角色反应与细节请结合当前剧情和人物性格自由发挥，不必机械照搬）】\n' + firstGuide)

  reply = '我们还可以聊聊失踪者最后一次露面。'
  const following = await ask('following', '脑暴一下其他方向，先不应用。')
  assert.equal(following.traceSessionId, first.traceSessionId)
  assert.equal(following.turns.at(-1).reply, reply)
  assert.equal(following.turns.at(-1).applied, false)
  assert.deepEqual(following.guideQueue.pending, [firstGuide])
  assert.match(JSON.stringify(native.requests.at(-1).messages), /让密信牵出失踪案/)
  assert.doesNotMatch(following.lastRequest.prompt, /旅人读到密信|让密信牵出失踪案/)
  await native.restart()

  turn = 2
  scene = '旅人发现了旧地图。'
  assert.equal(state.context.storyTurn, 1)
  nextGuide = '先追查信件来历，关系维持原有戒备。'
  await ask('catch-up', '读一下刚写的正文，按原来的方向更新 Guide。')
  const reviewTrace = state.traceSessionId
  assert.equal(reviewTrace, first.traceSessionId)
  const reviewMessages = native.requests.at(-1).messages
  const userMessage = reviewMessages.findLast(message => message.content.some(block => block.text === '读一下刚写的正文，按原来的方向更新 Guide。'))
  assert.equal(userMessage?.role, 'user')
  const contextMessage = reviewMessages.findLast(message => message.content.some(block => block.text?.includes('旅人发现了旧地图')))
  assert.equal(contextMessage?.role, 'user')
  assert.match(contextMessage.content.map(block => block.text).join('\n'), /<本局资料>[\s\S]*旅人发现了旧地图[\s\S]*<\/本局资料>/)
  assert.equal(state.turns.at(-1).applied, true)
  assert.match(JSON.stringify(reviewMessages), /旅人读到密信/)
  assert.doesNotMatch(state.lastRequest.prompt, /旅人读到密信/)
  assert.match(await guide({ gameId, turn: 3, storyTurn: 3 }), /先追查信件来历/)

  scene = '改写后旅人先去客栈了。'
  await changeTimeline({ gameId, kind: 'edit', turn: 1, textVersion: 'edited-1' })
  assert.equal(state.turns.length, 3)
  assert.match(await guide({ gameId, turn: 3, storyTurn: 3 }), /先追查信件来历/)
  const edited = await ask('edited', '这一版的情节如何推进？')
  assert.notEqual(edited.traceSessionId, reviewTrace)
  const editedMessages = JSON.stringify(native.requests.at(-1).messages)
  assert.match(editedMessages, /改写后旅人先去客栈/)
  assert.doesNotMatch(editedMessages, /发现了旧地图|脑暴一下其他方向/)

  const reset = await handlers.get(name + '/reset')({ gameId })
  assert.deepEqual(reset.turns, [])
  assert.equal(reset.traceSessionId, undefined)
  const reopened = await ask('reopened', '重新从头聊。')
  assert.notEqual(reopened.traceSessionId, edited.traceSessionId)
  const reopenedMessages = JSON.stringify(native.requests.at(-1).messages)
  assert.match(reopenedMessages, /改写后旅人先去客栈/)
  assert.doesNotMatch(reopenedMessages, /这一版的情节如何推进/)
  assert.ok((await native.backgroundChildren()).some(child => child.id === edited.traceSessionId))
  assert.equal(members.size, 0)
})
