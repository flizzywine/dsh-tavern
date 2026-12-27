import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chatHistoryFullyRetained,
  compactChatHistory,
  measureChatContextPressure,
  migrateSessionCompactionToChat,
  readVerifiedStorySummaries,
  trimChatCompactionForTurn
} from '../tavern-plugin/lib/domain/chat-compaction.js'
import { installCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { checkCleanPlayRequestInvariants } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { toolResultTexts } from '../tavern-plugin/lib/domain/tool-settlement-context.js'
import { createActiveTurnToolResults, surfaceToolResults } from '../tavern-plugin/lib/domain/surface-tool-results.js'
import { bodyGenerationWorldbookResults } from '../tavern-plugin/lib/domain/body-generation-worldbook.js'
import { recentWorldbookLookups } from '../tavern-plugin/lib/domain/worldbook-title-hints.js'
import { STORY_SUMMARY_NOTE } from '../tavern-plugin/lib/domain/story-compaction.js'
import { registerRequestHooks } from '../tavern-plugin/lib/hooks/request.js'

function textMsg(role, text, extra = {}) {
  return { role, content: [{ type: 'text', text }], ...extra }
}

function makeChatWithRounds(count) {
  const messages = [{ role: 'assistant', greeting: true, turn: 1, messageUid: 'uid-g0', text: '开场白' }]
  for (let i = 2; i <= count + 1; i += 1) {
    messages.push({ role: 'user', turn: i, messageUid: `uid-u${i}`, text: `第${i}轮玩家输入` })
    messages.push({ role: 'assistant', turn: i, messageUid: `uid-a${i}`, text: `第${i}轮剧情正文内容` })
  }
  return { id: 'chat-cmp', mode: 'story', sessionId: 'sess-cmp', messages }
}

test('Chat 侧分卷压缩：保留最近 K 轮原文、产出权威 chat.compaction、超预算自动合并旧卷，且支持回滚/删楼层裁剪', async () => {
  const chat = makeChatWithRounds(5) // turns 1(greeting), 2, 3, 4, 5, 6

  assert.equal(chatHistoryFullyRetained({ chat, retainRounds: 10 }), true)
  assert.equal(chatHistoryFullyRetained({ chat, retainRounds: 2 }), false)

  const seenSummaryPrompts = []
  const res1 = await compactChatHistory({
    chat,
    retainRounds: 2,
    volumeBudget: 5000,
    baseInstruction: '请总结剧情。',
    streamSummary: async messages => {
      seenSummaryPrompts.push(messages)
      return '【第 1–4 轮剧情摘要】\n前四轮核心进展。'
    }
  })

  assert.equal(res1.changed, true)
  assert.equal(res1.throughTurn, 4)
  assert.equal(res1.throughMessageUid, 'uid-a4')
  assert.equal(res1.compaction.volumes.length, 1)
  assert.equal(seenSummaryPrompts[0].some(m => m.content[0].text.includes('第5轮')), false, '最近保留的 2 轮（第5、6轮）不应被折叠进摘要')

  // 继续推进并触发第二次压缩，且刻意设极小 volumeBudget 验证旧卷合并为前情总览
  const chat2 = {
    ...makeChatWithRounds(8), // turns up to 9
    compaction: res1.compaction
  }
  let mergedCalled = false
  const res2 = await compactChatHistory({
    chat: chat2,
    retainRounds: 2,
    volumeBudget: 5, // 迫使合并旧卷
    baseInstruction: '请总结新剧情。',
    mergeVolumes: async mergeSpec => {
      mergedCalled = true
      assert.ok(mergeSpec.prompt.includes('前四轮核心进展'))
      return '合并后的精炼前情总览'
    },
    streamSummary: async () => '【第 5–7 轮剧情摘要】\n第五到七轮进展。'
  })

  assert.equal(mergedCalled, true)
  assert.equal(res2.changed, true)
  assert.equal(res2.throughTurn, 7)
  assert.equal(res2.compaction.volumes.length, 2)
  assert.equal(res2.compaction.volumes[0].kind, 'overview')
  assert.ok(res2.compaction.volumes[0].text.startsWith('【前情总览'))
  assert.equal(res2.compaction.volumes[1].throughTurn, 7)
  const saved = { ...chat2, compaction: res2.compaction }
  assert.deepEqual(readVerifiedStorySummaries(saved, 9).map(({ kind, fromTurn, throughTurn, visibility }) =>
    [kind, fromTurn, throughTurn, visibility]), [
    ['overview', 1, 4, 'may-include-private-context'], ['volume', 5, 7, 'may-include-private-context']
  ])
  assert.deepEqual(readVerifiedStorySummaries({ ...saved, messages: saved.messages.slice(0, 9) }, 5).map(volume => volume.throughTurn), [4])
  const edited = structuredClone(saved)
  edited.messages[2].text = '早期正文被改写，原楼层 UID 保持不变'
  assert.deepEqual(readVerifiedStorySummaries(edited, 9), [])
  const withoutProof = structuredClone(saved)
  for (const volume of withoutProof.compaction.volumes) delete volume.sourceRange
  assert.deepEqual(readVerifiedStorySummaries(withoutProof, 9), [])

  // 回滚到第 5 轮：应丢弃覆盖第 7 轮的新卷，保留截至第 4 轮的总览
  const trimmedTo5 = trimChatCompactionForTurn(res2.compaction, 5, chat2.messages.slice(0, 9))
  assert.ok(trimmedTo5)
  assert.equal(trimmedTo5.volumes.length, 1)
  assert.equal(trimmedTo5.throughTurn, 4)

  // 回滚到第 2 轮：所有卷均超范围，整体置空
  const trimmedTo2 = trimChatCompactionForTurn(res2.compaction, 2, chat2.messages.slice(0, 3))
  assert.equal(trimmedTo2, null)
})

test('老存档懒迁移：从 session checkpoint 精准提取 volumes 并按 <recent_transcript> 退位', () => {
  const chat = makeChatWithRounds(4) // turns 1..5
  const events = [
    { seq: 0, type: 'assistant/message', surfaceOp: 'append', data: { turn: 2, message: textMsg('assistant', '第2轮剧情正文内容', { source: { kind: 'model' } }) } },
    { seq: 1, type: 'assistant/message', surfaceOp: 'append', data: { turn: 3, message: textMsg('assistant', '第3轮剧情正文内容', { source: { kind: 'model' } }) } },
    { seq: 2, type: 'assistant/message', surfaceOp: 'append', data: { turn: 4, message: textMsg('assistant', '第4轮剧情正文内容', { source: { kind: 'model' } }) } },
    { seq: 3, type: 'compaction/summary', data: { compactionId: 'c-old', shadowedSeqs: [0, 1, 2] } },
    {
      seq: 4,
      type: 'user/message',
      surfaceOp: { op: 'replace', startSeq: 0, endSeq: 2 },
      sourceEventSeqs: [0, 1, 2],
      data: {
        id: 'cp-old',
        role: 'user',
        source: { kind: 'compact-checkpoint', compactionId: 'c-old' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          { type: 'text', text: '【前情总览】\n早期摘要。' },
          { type: 'text', text: '<recent_transcript>\n最近 1 轮原文（未压缩，按时间顺序）\n\n[玩家]\n第4轮玩家输入\n\n[正文]\n第4轮剧情正文内容\n</recent_transcript>' },
          { type: 'text', text: '</compacted-summary>' }
        ]
      }
    }
  ]
  const session = {
    id: 'sess-cmp',
    events,
    surface: { nodes: [4] },
    eventAt: seq => events.find(e => e.seq === Number(seq)) || null
  }
  const { compaction, migrated } = migrateSessionCompactionToChat(chat, session)
  assert.equal(migrated, true)
  assert.equal(compaction.throughTurn, 3, 'shadowed 到第4轮但含1轮原文，真实截止应退到第3轮')
  assert.equal(compaction.throughMessageUid, 'uid-a3')
  assert.equal(compaction.migratedFromSession.compactionId, 'c-old')

  // 基于权威 Chat 的上下文压力计量不受未压缩 session.surface 影响
  const pressure = measureChatContextPressure({ chat: { ...chat, compaction }, modelWindow: 10000 })
  assert.ok(pressure && pressure.totalTokens > 0 && pressure.percent < 100)
})

test('宿主挂点隔离：installCompactionPolicy 拦截 compactPressure（防切模型误杀）且 agent/request-error 绕开 replaceGeneration 自动重试', async () => {
  let nativePressureCalls = 0
  const engine = {
    async compactIfNeeded() { return null },
    async compactPressure() { nativePressureCalls += 1; return { native: true } }
  }
  const dispose = installCompactionPolicy(engine, async (_a, _t, _s, fb) => fb(), {
    compactPressure: async (native, target, header, signal, modelSwitch) => {
      if (target.session.id === 'play-session') return null
      return native.call(engine, target, header, signal, modelSwitch)
    }
  })

  assert.equal(await engine.compactPressure({ session: { id: 'play-session' } }, {}, null, true), null)
  assert.equal(nativePressureCalls, 0, '前台游玩切模型时不得触发原生 compactPressure')
  assert.deepEqual(await engine.compactPressure({ session: { id: 'bg-session' } }, {}, null, true), { native: true })
  assert.equal(nativePressureCalls, 1)
  dispose()

  // 测试 agent/request-error 溢出接管：不改动 session.surface.replaceGeneration 也能返回 { kind: 'retry' }
  const handlers = []
  const ctx = {
    on(event, fn, opts) {
      if (event === 'agent/request-error') {
        if (opts?.prepend) handlers.unshift(fn)
        else handlers.push(fn)
      }
    }
  }
  let overflowCompacted = 0
  registerRequestHooks({
    backgroundAgentRunner: { owns: () => false },
    chatForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
    chatOverflowCompaction: async () => { overflowCompacted += 1; return { changed: true } },
    ctx,
    foregroundStrategies: {},
    requestCoordinates: new Map(),
    requestIdForMessages: () => 'r1',
    sessionStore: { flush: async () => {} },
    tavernRetryLimiter: { handle: (_p, next) => next() }
  })

  const runChain = async payload => {
    let idx = 0
    const next = () => (idx < handlers.length ? handlers[idx++](payload, next) : { kind: 'fail' })
    return next()
  }

  const decision = await runChain({
    agent: { session: { id: 'play-session' } },
    turn: 5,
    failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context length exceeded' }
  })
  assert.equal(overflowCompacted, 1)
  assert.deepEqual(decision, { kind: 'retry' })
})

test('foreground off blocks overflow compaction and retry on preview and legacy hooks', async () => {
  for (const { hostCompatibility, event, preview } of [
    { hostCompatibility: '0.4.0-rc.1', event: 'agent/request-finish', preview: true },
    { hostCompatibility: '0.2.2-rc.5', event: 'agent/request-error', preview: false },
  ]) {
    const handlers = []
    const ctx = {
      on(name, fn, opts) {
        if (name !== event) return
        if (opts?.prepend) handlers.unshift(fn)
        else handlers.push(fn)
      }
    }
    let overflowCompacted = 0
    registerRequestHooks({
      hostCompatibility,
      backgroundAgentRunner: { owns: () => false },
      chatForSession: async () => ({ id: 'c1', mode: 'story' }),
      chatHeaderForSession: async () => ({ id: 'c1', mode: 'story' }),
      foregroundOverflowEnabled: async () => false,
      chatOverflowCompaction: async () => { overflowCompacted += 1; return { changed: true } },
      ctx,
      foregroundStrategies: {},
      requestCoordinates: new Map(),
      requestIdForMessages: () => 'r1',
      sessionStore: { flush: async () => {} },
      tavernRetryLimiter: { handle: (_p, next) => next() }
    })
    const runChain = async payload => {
      let index = 0
      const next = () => (index < handlers.length ? handlers[index++](payload, next) : { kind: 'fail' })
      return next()
    }
    const decision = await runChain({
      agent: { session: { id: 'play-session' } },
      turn: 5,
      failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context length exceeded' }
    })
    assert.equal(overflowCompacted, 0, `${preview ? 'preview' : 'legacy'}: off must not summarize or retry overflow`)
    assert.notEqual(decision?.kind, 'retry')
    if (preview) assert.equal(decision, undefined)
    else assert.deepEqual(decision, { kind: 'fail' })
  }
})

test('keepTransientFramesOffSurface：瞬态帧不写入 agent/pre-step（不污染 surface），请求尾部依然 100% 自包含', async () => {
  const chat = makeChatWithRounds(2)
  const frame = {
    kind: 'foreground',
    frameId: 'f-off-1',
    operationId: 'op-off-1',
    turn: 4,
    userInput: { sourceText: '下一轮行动', projectedText: '下一轮行动' },
    contributions: [
      { slot: 'writingRules', text: '正文规则A', source: { stage: 'context-plan', sectionKind: 'base' } },
      { slot: 'activeWorldbook', text: '<lorebook_activated>当前世界书</lorebook_activated>', entries: [{ ref: 'wb:1', text: '当前世界书' }], source: { stage: 'context-plan', sectionKind: 'worldbook' } }
    ],
    source: { regenerationMaterials: { worldbookEntries: [{ ref: 'wb:1', text: '当前世界书' }] } }
  }

  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      keepTransientFramesOffSurface: true,
      modeFor: async () => 'story',
      filterMessages: m => m,
      resolvePreset: async () => null,
      prepareTurn: async () => ({ frame }),
      appendFrame: ({ messages }) => ({
        messages: messages.concat([
          textMsg('user', '<lorebook_activated>当前世界书</lorebook_activated>', { id: 'wb-4', source: { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' } }),
          textMsg('user', '本轮前景指令', { id: 'fg-4', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' } })
        ]),
        receipt: { appended: true }
      }),
      recordFrame() {},
      visibleTools: async () => [],
      controlledToolNames: new Set()
    }
  })

  const inputMsg = textMsg('user', '下一轮行动', { id: 'u-4', source: { kind: 'user' } })
  const stepDecision = await strategies.prepareStep({
    sessionId: 'sess-cmp',
    chat,
    payload: { turn: 4, step: 1, messages: [inputMsg], agent: { session: { id: 'sess-cmp', events: [], surface: { nodes: [] } } } },
    decision: { kind: 'enter', messages: [inputMsg] },
    requestId: 'req-4'
  })

  // pre-step 返回给 DSH session.surface 的只有玩家输入本身，零瞬态帧污染
  assert.equal(stepDecision.messages.length, 1)
  assert.equal(stepDecision.messages[0].id, 'u-4')
  assert.equal(strategies.keepsTransientFramesOffSurface('sess-cmp'), true)

  // 追加 variable-changes 到当轮内存尾部
  strategies.stageTurnContext('sess-cmp', [
    textMsg('user', '<variable_changes>hp: 10 -> 8</variable_changes>', { id: 'vc-4', source: { kind: 'plugin:dsh-tavern', form: 'variable-changes' } })
  ])

  const req = strategies.projectRequest({
    sessionId: 'sess-cmp',
    provider: 'anthropic',
    model: 'claude',
    messages: [
      textMsg('system', '系统提示词', { id: 'sys-1', source: { kind: 'system-prompt' } }),
      inputMsg
    ]
  })

  const inv = checkCleanPlayRequestInvariants(req.messages)
  assert.equal(inv.ok, true, inv.violations.join(', '))
  const full = req.messages.map(m => m.content.map(b => b.text || '').join('')).join('\n')
  assert.ok(full.includes('当前世界书'))
  assert.ok(full.includes('正文规则A'))
  assert.ok(full.includes('本轮前景指令'))
  assert.ok(full.includes('hp: 10 -> 8'))
})

test('次级 surface 消费者优先读权威 Chat 与当轮内存缓冲（不依赖 session.surface）', () => {
  const chat = {
    messages: [
      { role: 'assistant', turn: 2, text: 'r2', modToolResults: [{ tool: 'tavern_check', text: 'check-r2' }], worldbookLookups: { paths: ['wb/a.md'], ids: ['id-a'] } },
      { role: 'assistant', turn: 3, text: 'r3', modToolResults: [{ tool: 'tavern_check', text: 'check-r3' }], worldbookLookups: { paths: ['wb/b.md'], ids: ['id-b'] } }
    ]
  }
  const active = createActiveTurnToolResults()
  active.record('s1', 4, 'tavern_check', 'check-r4-live')

  const settled = toolResultTexts(null, ['tavern_check'], { after: 2, upTo: 3, chat })
  assert.deepEqual(settled.get('tavern_check'), ['check-r3'])

  const liveHistory = surfaceToolResults(null, 'tavern_check', 4, { chat, activeResults: active.read('s1', 4, 'tavern_check') })
  assert.deepEqual(liveHistory, ['check-r2', 'check-r3', 'check-r4-live'])

  const wbResults = bodyGenerationWorldbookResults(null, 4, () => false, {
    activeLookups: [{ tool: 'query_lorebook', text: '词条正文' }, { tool: 'query_lorebook', text: '词条正文' }]
  })
  assert.deepEqual(wbResults, [{ tool: 'query_lorebook', text: '词条正文' }])

  const lookups = recentWorldbookLookups(null, chat.messages, { chat })
  assert.deepEqual([...lookups.paths], ['wb/b.md', 'wb/a.md'])
  assert.deepEqual([...lookups.ids], ['id-b', 'id-a'])
})
