import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createCandidateGenerator } from '../tavern-plugin/lib/domain/candidate-generation.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { backgroundPrompt } from '../tavern-plugin/lib/domain/background-task-prompt.js'
import { createBackgroundAgentTask } from '../tavern-plugin/lib/background-agent-task.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()

function makeChatFixture({
  chatId = 'chat-linwei',
  sessionId = 'session-linwei',
  cardPath = 'cards/linwei.json',
  backgroundSessionId = 'background-resident-1',
  existingChoices = [{ type: 'action', actor: '我', text: '原有主对话候选项A' }, { type: 'scene', text: '原有场景切换' }]
} = {}) {
  return {
    id: chatId,
    sessionId,
    cardPath,
    mode: 'story',
    macroState: { userName: '阿澈' },
    messages: [
      { id: 'u1', role: 'user', turn: 1, text: '晚上一起吃宵夜吗？' },
      { id: 'a1', role: 'assistant', turn: 1, text: '林微低头看了一眼手机，嘴角轻轻扬起：“看你请什么。”' }
    ],
    candidates: {
      messageId: 'a1',
      choices: structuredClone(existingChoices),
      generatedAt: 1700000000000,
      requestId: 'native-req-1',
      operationId: 'op-native-1',
      traceSessionId: backgroundSessionId,
      traceSessionIds: [backgroundSessionId],
      traceMode: 'continuable',
      basedOn: { branchId: 'branch-main', revision: 2 }
    },
    timeline: {
      schemaVersion: 1,
      branchId: 'branch-main',
      revision: 2,
      participants: {
        background: {
          sessionId: backgroundSessionId,
          branchId: 'branch-main',
          status: 'current',
          boundary: 12,
          formatVersion: 4,
          lifetime: 'chat',
          syncedRevision: 2
        }
      },
      operations: {},
      checkpoints: []
    }
  }
}

function makeCardFixture(name = '林微') {
  return {
    name,
    description: '冷静克制但暗地关心玩家的青梅竹马。',
    personality: '嘴硬心软',
    scenario: '雨夜公寓楼下',
    system_prompt: '保持细腻自然的生活感。',
    post_history_instructions: '口语贴合当代微信聊天习惯。'
  }
}

test('candidateGenerator.generateTransient 复用原生 candidateAgent 历史与模型路由，透传 guidance/count 且不污染主候选状态', async () => {
  const chat = makeChatFixture()
  const originalCandidates = structuredClone(chat.candidates)
  const originalTimeline = structuredClone(chat.timeline)
  const card = makeCardFixture()
  const calls = []
  let writeChatCalled = 0
  let updateChatCalled = 0

  const selection = { provider: 'mock-provider', model: 'mock-bg-model', reasoningEffort: 'low' }
  const planner = createContextPlanner({ prompt: () => '' })
  const timeline = createStoryTimeline()

  const generator = createCandidateGenerator({
    prompt: () => 'native prompt',
    planner,
    timeline,
    store: {
      chatForSession: async id => (id === chat.sessionId ? chat : undefined),
      readChat: async id => (id === chat.id ? chat : undefined),
      readCard: async () => card,
      writeChat: async () => { writeChatCalled += 1 },
      updateChat: async () => { updateChatCalled += 1 }
    },
    model: {
      selection: () => selection,
      runCandidate: async input => {
        calls.push(input)
        // 验证 backgroundPrompt 能正确将 guidance 注入到提示词中
        const renderedPrompt = backgroundPrompt(input.messages, input.turnContext, input.task, input.system, input)
        assert.match(renderedPrompt, /微信手机聊天场景/)
        assert.match(renderedPrompt, /林微低头看了一眼手机/)
        const reply = await input.onToolCall({
          name: 'candidate_submit_choices',
          arguments: {
            candidates: [
              { text: '{{user}}请你吃楼下那家生煎，顺便带杯热奶茶', label: '自然约饭' },
              { text: '看你\\u60f3\\u5403什么，我这就下楼', label: '体贴顺从' },
              { text: '不请客，但可以分你一半关东煮', label: '嘴硬逗趣' },
              { text: '超出 count 的第四条应被裁剪', label: '多余项' }
            ]
          }
        })
        assert.equal(JSON.parse(reply).ok, true)
        return { text: '', traceSessionId: input.persistentSessionId || 'background-resident-1' }
      }
    }
  })

  const res = await generator.generateTransient({
    sessionId: chat.sessionId,
    guidance: '微信手机聊天场景：生成简短自然的微信口语回复，不要带旁白动作。',
    count: 3
  })

  assert.equal(res.ok, true)
  assert.equal(res.transient, true)
  assert.equal(res.mode, 'story')
  assert.equal(res.traceSessionId, 'background-resident-1')
  assert.equal(res.candidates.length, 3)
  assert.deepEqual(res.candidates, [
    { text: '阿澈请你吃楼下那家生煎，顺便带杯热奶茶', label: '自然约饭' },
    { text: '看你想吃什么，我这就下楼', label: '体贴顺从' },
    { text: '不请客，但可以分你一半关东煮', label: '嘴硬逗趣' }
  ])

  // 确认复用了原生 candidateAgent 持久会话与模型配置，并启用 ephemeralTurn
  assert.equal(calls.length, 1)
  assert.equal(calls[0].task, 'candidate')
  assert.equal(Object.hasOwn(calls[0], 'temperature'), false)
  assert.equal(calls[0].persistent, true)
  assert.equal(calls[0].persistentSessionId, 'background-resident-1')
  assert.equal(calls[0].ephemeralTurn, true)
  assert.deepEqual(calls[0].selection, selection)
  assert.equal(calls[0].candidateRequest.transient, true)
  assert.equal(calls[0].candidateRequest.count, 3)
  assert.equal(calls[0].candidateRequest.guidance, '微信手机聊天场景：生成简短自然的微信口语回复，不要带旁白动作。')
  assert.equal(calls[0].tools[0].parameters.properties.candidates.maxItems, 3)

  // 确认未写入存档，未污染主聊天框原生候选项与时间线
  assert.equal(writeChatCalled, 0)
  assert.equal(updateChatCalled, 0)
  assert.deepEqual(chat.candidates, originalCandidates)
  assert.deepEqual(chat.timeline, originalTimeline)
})

test('candidateGenerator.generateTransient 兼容旧版 candidateAgent、原生工具返回结构回退与 AbortSignal', async () => {
  const chat = makeChatFixture({ backgroundSessionId: 'legacy-bg-session' })
  delete chat.timeline
  chat.candidateAgent = { sessionId: 'legacy-bg-session', updatedAt: 1700000000000 }
  const card = makeCardFixture()
  const calls = []

  const generator = createCandidateGenerator({
    prompt: () => 'native prompt',
    planner: createContextPlanner({ prompt: () => '' }),
    timeline: createStoryTimeline(),
    store: {
      chatForSession: async () => chat,
      readChat: async () => chat,
      readCard: async () => card,
      writeChat: async () => {},
      updateChat: async () => {}
    },
    model: {
      selection: () => ({ provider: 'p', model: 'm' }),
      runCandidate: async input => {
        calls.push(input)
        // 模拟模型沿用历史习惯提交了原生 actors/actions 结构
        await input.onToolCall({
          name: 'candidate_submit_choices',
          arguments: {
            actions: ['好啊，十点楼下见', '我先把作业写完再下去', '好啊，十点楼下见']
          }
        })
        return { text: '', traceSessionId: 'legacy-bg-session' }
      }
    }
  })

  // 已中止的 signal 应立即拦截，不发起模型调用
  const aborted = new AbortController()
  aborted.abort(new Error('插件取消了微信候选项请求'))
  await assert.rejects(
    generator.generateTransient({ sessionId: chat.sessionId, guidance: '微信回复', signal: aborted.signal }),
    /插件取消了微信候选项请求/
  )
  assert.equal(calls.length, 0)

  // 正常调用回退解析 + 去重 + 钳制 count=1
  const res = await generator.generateTransient({ sessionId: chat.sessionId, guidance: '只给一条', count: 0 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].persistentSessionId, 'legacy-bg-session')
  assert.equal(res.candidates.length, 1)
  assert.equal(res.candidates[0].text, '好啊，十点楼下见')
})

test('background-agent-task: ephemeralTurn=true 在常驻 candidateAgent 上执行后自动回退表面历史，不污染主历史', async () => {
  const events = [
    { seq: 0, type: 'system/message', data: { id: 'sys-0', role: 'system', content: [{ type: 'text', text: 'sys' }] } },
    { seq: 1, type: 'user/message', data: { id: 'tavern-session-prefix:1', role: 'user', content: [{ type: 'text', text: 'stable prefix' }] } },
    { seq: 2, type: 'turn/start', data: { turn: 1 } },
    { seq: 3, type: 'user/message', data: { id: 'u-prev', role: 'user', content: [{ type: 'text', text: 'earlier native settlement' }] } },
    { seq: 4, type: 'assistant/message', data: { turn: 1, step: 1, message: { id: 'a-prev', role: 'assistant', content: [{ type: 'text', text: 'ok' }], source: { kind: 'model', provider: 'p', model: 'm' } } } },
    { seq: 5, type: 'turn/end', data: { turn: 1 } }
  ]
  const surface = { nodes: [0, 1, 3, 4] }
  let flushed = 0
  const session = {
    id: 'background-resident-1',
    header: { id: 'background-resident-1', parentSession: 'session-linwei' },
    surface,
    get seq() { return events.length },
    snapshotEvents() { return events },
    eventAt(seq) { return events.find(e => e.seq === seq) },
    append(type, data, extra) {
      const seq = events.length
      const surfaceOp = extra?.surfaceOp || extra
      const ev = { seq, type, data, ...(surfaceOp?.op ? { surfaceOp } : {}) }
      events.push(ev)
      if (surfaceOp?.op === 'replace') {
        const range = surfaceOp.range || surfaceOp
        const start = range.start
        const end = range.end
        const next = []
        let inserted = false
        for (const node of surface.nodes) {
          if (node >= start && node <= end) {
            if (!inserted) { next.push(seq); inserted = true }
          } else next.push(node)
        }
        surface.nodes = next
      } else if (type === 'user/message' || type === 'assistant/message') {
        surface.nodes.push(seq)
      }
      return ev
    }
  }
  const agent = {
    session,
    followup(message) {
      session.append('turn/start', { turn: 2 })
      session.append('user/message', message)
      session.append('assistant/message', {
        turn: 2,
        step: 1,
        message: { id: 'a-transient', role: 'assistant', content: [{ type: 'text', text: 'transient reply' }], source: { kind: 'model', provider: 'p', model: 'm' } }
      })
      session.append('turn/end', { turn: 2 })
    },
    async whenIdle() {}
  }

  let candidateSectionsCalled = 0
  const taskRunner = createBackgroundAgentTask({
    flushSession: async () => { flushed += 1 },
    pluginCandidate: () => ({
      sections: async () => {
        candidateSectionsCalled += 1
        return [{ text: 'should be skipped for transient' }]
      }
    }),
    modelIdleTimeoutMs: 5000
  })

  const state = {
    input: {
      task: 'candidate',
      sessionId: 'session-linwei',
      selection: { provider: 'p', model: 'm' },
      tools: [],
      acceptWithoutText: () => true
    },
    ctx: { tools: { register: () => () => {} } }
  }

  const res = await taskRunner.execute(
    { agent, state, traceSessionId: 'background-resident-1', persistent: true },
    {
      task: 'candidate',
      sessionId: 'session-linwei',
      selection: { provider: 'p', model: 'm' },
      system: 'transient prompt',
      backgroundContext: 'stable prefix',
      turnContext: 'turn state',
      messages: [],
      candidateRequest: { text: 'submit 3', guideText: '', guidance: '微信口语回复', scriptMode: false, transient: true, count: 3 },
      persistent: true,
      ephemeralTurn: true
    }
  )

  assert.equal(candidateSectionsCalled, 0, 'transient candidate 不应混入主剧情插件的 candidate sections')
  assert.equal(res.traceBoundary, 5, 'ephemeralTurn 完成后 traceBoundary 应回退到请求前的 turn/end (seq=5)')
  assert.ok(flushed >= 1, '回退表面后应持久化 flush')
  // 检查表面上原有的 system/prefix/u-prev/a-prev 完整保留，瞬态回合已被空占位符替换且不在可见表面中
  assert.deepEqual(surface.nodes.slice(0, 4), [0, 1, 3, 4])
  const visibleEvents = surface.nodes.map(seq => session.eventAt(seq))
  assert.equal(visibleEvents.some(ev => ev?.data?.message?.id === 'a-transient'), false, '瞬态回复不应留在可见表面')
  const tailEvent = visibleEvents.at(-1)
  assert.equal(tailEvent?.type, 'assistant/message')
  assert.deepEqual(tailEvent?.data?.message?.content, [])
})

test('ctx.tavern.generateCandidates: 权限作用域、参数校验、count 钳制与端到端调用', { skip: !cordis }, async t => {
  const { Context } = cordis
  const ctx = new Context()
  t.after(() => ctx.stop?.())

  const linweiChat = makeChatFixture({ chatId: 'chat-linwei', sessionId: 'game-linwei', cardPath: 'cards/linwei.json' })
  const otherChat = makeChatFixture({ chatId: 'chat-other', sessionId: 'game-other', cardPath: 'cards/other.json' })
  const originalLinweiCandidates = structuredClone(linweiChat.candidates)

  const capturedCalls = []
  const generator = createCandidateGenerator({
    prompt: () => 'native prompt',
    planner: createContextPlanner({ prompt: () => '' }),
    timeline: createStoryTimeline(),
    store: {
      chatForSession: async id => (id === 'game-linwei' ? linweiChat : id === 'game-other' ? otherChat : undefined),
      readChat: async id => (id === 'chat-linwei' ? linweiChat : id === 'chat-other' ? otherChat : undefined),
      readCard: async () => makeCardFixture(),
      writeChat: async () => {},
      updateChat: async () => {}
    },
    model: {
      selection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
      runCandidate: async input => {
        capturedCalls.push(input)
        await input.onToolCall({
          name: 'candidate_submit_choices',
          arguments: {
            candidates: [
              { text: '刚到家，你睡了吗？', label: '日常问候' },
              { text: '楼下便利店买了你喜欢的抹茶蛋糕', label: '投喂示好' },
              { text: '明天几点出发？', label: '确认行程' },
              { text: '第四条', label: '四' },
              { text: '第五条', label: '五' },
              { text: '第六条', label: '六' },
              { text: '第七条应被钳制', label: '七' }
            ]
          }
        })
        return { text: '', traceSessionId: input.persistentSessionId }
      }
    }
  })

  const api = createTavernPluginApi({
    ctx,
    resolveGame: async id => {
      if (id === 'game-linwei') return { sessionId: 'game-linwei', chatId: 'chat-linwei' }
      if (id === 'game-other') return { sessionId: 'game-other', chatId: 'chat-other' }
      return null
    },
    cardPathOf: async id => (id === 'game-linwei' ? 'cards/linwei.json' : id === 'game-other' ? 'cards/other.json' : null),
    runningUserPlugins: new Map([
      ['linwei-phone', { runtimeName: 'linwei-phone', origin: 'card' }],
      ['global-helper', { runtimeName: 'global-helper', origin: 'global' }]
    ]),
    cardScope: async () => new Map([
      ['linwei-phone', { cards: ['cards/linwei.json'] }]
    ]),
    generateCandidates: async ({ gameId, guidance, count, transient, signal }) => {
      assert.equal(transient, true)
      return await generator.generateTransient({ sessionId: gameId, guidance, count, signal })
    },
    logger: { warn() {}, error() {} }
  })

  ctx.provide('tavern', api.service)
  assert.equal(api.capabilities.generateCandidates, 1)

  let phoneTavern
  ctx.plugin({
    name: 'linwei-phone',
    inject: ['tavern'],
    apply(subCtx) { phoneTavern = subCtx.tavern }
  })
  let globalTavern
  ctx.plugin({
    name: 'global-helper',
    inject: ['tavern'],
    apply(subCtx) { globalTavern = subCtx.tavern }
  })
  await new Promise(resolve => setTimeout(resolve, 20))

  // 1. 合法卡内插件调用自己的 gameId：默认 count=3、transient=true，复用 candidateAgent 且不污染主候选
  const phoneRes = await phoneTavern.generateCandidates({
    gameId: 'game-linwei',
    guidance: '  林微随身手机微信界面：生成简短自然口语回复  '
  })
  assert.equal(phoneRes.ok, true)
  assert.equal(phoneRes.transient, true)
  assert.equal(phoneRes.mode, 'story')
  assert.equal(phoneRes.candidates.length, 3)
  assert.equal(capturedCalls.length, 1)
  assert.equal(capturedCalls[0].persistentSessionId, 'background-resident-1')
  assert.equal(capturedCalls[0].candidateRequest.guidance, '林微随身手机微信界面：生成简短自然口语回复')
  assert.equal(capturedCalls[0].candidateRequest.count, 3)
  assert.deepEqual(linweiChat.candidates, originalLinweiCandidates, '主聊天框原生候选项列表未被覆写')

  // 2. count 钳制 1–6（传入 99 钳制为 6，传入 -3 钳制为 1）
  const maxRes = await globalTavern.generateCandidates({ gameId: 'game-linwei', count: 99 })
  assert.equal(maxRes.candidates.length, 6)
  assert.equal(capturedCalls.at(-1).candidateRequest.count, 6)
  const minRes = await globalTavern.generateCandidates({ gameId: 'game-linwei', count: -3 })
  assert.equal(minRes.candidates.length, 1)
  assert.equal(capturedCalls.at(-1).candidateRequest.count, 1)

  // 3. 卡内插件越权访问其他人物卡的 gameId -> TAVERN_PLUGIN_SCOPE
  await assert.rejects(
    phoneTavern.generateCandidates({ gameId: 'game-other', guidance: '越权测试' }),
    err => err?.code === 'TAVERN_PLUGIN_SCOPE'
  )

  // 4. 不存在的 gameId -> TAVERN_PLUGIN_NOT_FOUND
  await assert.rejects(
    globalTavern.generateCandidates({ gameId: 'game-missing' }),
    err => err?.code === 'TAVERN_PLUGIN_NOT_FOUND'
  )

  // 5. 非法参数拦截
  await assert.rejects(globalTavern.generateCandidates({ gameId: '' }), /gameId 必须是非空字符串/)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: '' }), err => err?.code === 'TAVERN_PLUGIN_SCOPE')
  await assert.rejects(phoneTavern.generateCandidates(null), TypeError)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', guidance: 123 }), TypeError)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', guidance: 'a'.repeat(20001) }), /guidance 不能超过/)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', count: Number.NaN }), TypeError)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', count: '3' }), TypeError)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', transient: 'yes' }), TypeError)
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', signal: 'bad' }), TypeError)

  const preAborted = new AbortController()
  preAborted.abort(new Error('提前取消'))
  await assert.rejects(phoneTavern.generateCandidates({ gameId: 'game-linwei', signal: preAborted.signal }), /提前取消/)
})
