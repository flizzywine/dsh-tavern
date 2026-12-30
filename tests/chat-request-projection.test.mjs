import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import {
  checkCleanPlayRequestInvariants,
  frozenHistoryProse,
  hasUnloadedChatRows,
  isUnloadedChatRow,
  projectChatBackedPlayMessages,
  projectChatHistoryMessages,
  projectSelfContainedTurnContext,
  resolveHistoryCompactionBoundary,
  sanitizeFallbackPlayMessages
} from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { projectOpeningGreeting } from '../tavern-plugin/lib/domain/opening-greeting.js'
import { cardSystemPromptText } from '../tavern-plugin/lib/domain/card-system-prompt.js'
import { createForegroundFrameSessionAdapter } from '../tavern-plugin/lib/domain/foreground-frame-session-adapter.js'
import {
  createScopedMessages,
  fillScopedMessages,
  hasUnloadedMessages,
  isScopedMessages,
  unloadedMessageIndices
} from '../tavern-plugin/lib/domain/scoped-messages.js'
import {
  chatHistoryFullyRetained,
  compactChatHistory,
  trimChatCompactionForTurn
} from '../tavern-plugin/lib/domain/chat-compaction.js'
import { helperMessagesComplete } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import {
  applyRegenerationProjection,
  lastFailedTurnBefore,
  planRegenerationSurface,
  regenerationProjection
} from '../tavern-plugin/lib/domain/rollback-surface.js'
import { STORY_SUMMARY_NOTE } from '../tavern-plugin/lib/domain/story-compaction.js'

function textMsg(role, text, extra = {}) {
  return {
    role,
    content: [{ type: 'text', text }],
    ...extra
  }
}

function makeFakeSession(events = []) {
  const list = events.map((event, idx) => ({ seq: idx, ...event }))
  const nodes = []
  for (const ev of list) {
    if (ev.surfaceOp === 'append') nodes.push(ev.seq)
    else if (ev.surfaceOp?.op === 'replace') {
      const start = nodes.indexOf(ev.surfaceOp.startSeq)
      const end = nodes.indexOf(ev.surfaceOp.endSeq)
      if (start >= 0 && end >= start) nodes.splice(start, end - start + 1, ev.seq)
      else nodes.push(ev.seq)
    }
  }
  const session = {
    id: 'session-test',
    header: { version: 4, id: 'session-test' },
    events: list,
    surface: { nodes },
    eventAt(seq) { return list.find(item => item.seq === Number(seq)) || null },
    append(type, data, intent = {}) {
      const seq = list.length
      const ev = { seq, type, data, ...(intent.surfaceOp ? { surfaceOp: intent.surfaceOp } : {}), ...(intent.sourceEventSeqs ? { sourceEventSeqs: intent.sourceEventSeqs } : {}) }
      list.push(ev)
      if (intent.surfaceOp === 'append') {
        nodes.push(seq)
      } else if (intent.surfaceOp?.op === 'replace') {
        const start = nodes.indexOf(intent.surfaceOp.startSeq)
        const end = nodes.indexOf(intent.surfaceOp.endSeq)
        if (start >= 0 && end >= start) nodes.splice(start, end - start + 1, seq)
        else nodes.push(seq)
      }
      return ev
    }
  }
  return session
}

test('混沌回归：脏 surface 含已禁用世界书/失败尾/重生成残留时，实际发送严格只含权威 Chat 历史与当前生效上下文', async () => {
  const authoritativeChat = {
    id: 'chat-chaos',
    mode: 'story',
    cardName: '通用自适应MVU示范卡',
    regenInProgress: true,
    regenRecovery: {
      id: 'regen-op-3',
      targetMessageUid: 'msg-a2',
      unansweredTail: false
    },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'msg-g0', text: '【导演席已就绪】' },
      { role: 'user', turn: 2, messageUid: 'msg-u1', text: '第一轮玩家指令' },
      { role: 'assistant', turn: 2, messageUid: 'msg-a1', text: '第一轮已编辑后的权威正文' },
      { role: 'tavern-helper', tavernRole: 'user', messageUid: 'msg-h1', text: '脚本注入的可见事件' },
      { role: 'tavern-helper', tavernRole: 'user', tavernHidden: true, messageUid: 'msg-h2', text: '隐藏脚本不应发送' },
      { role: 'user', turn: 3, messageUid: 'msg-u2', text: '太千篇一律了 毫无创意' },
      { role: 'assistant', turn: 3, messageUid: 'msg-a2', regenerationDiscarded: true, text: '旧拒答正文不应发送' }
    ]
  }

  const currentFrame = {
    kind: 'foreground',
    frameId: 'frame-regen-3',
    operationId: 'regen-op-3',
    turn: 9,
    userInput: { sourceText: '太千篇一律了 毫无创意', projectedText: '太千篇一律了 毫无创意' },
    contributions: [
      {
        slot: 'writingRules',
        text: '<story_rules>只写当前有效规则</story_rules>',
        source: { stage: 'context-plan', sectionKind: 'base' }
      },
      {
        slot: 'activeWorldbook',
        text: '<lorebook_activated>当前生效条目：现代写实文风</lorebook_activated>',
        entries: [{ ref: 'wb:modern', text: '当前生效条目：现代写实文风' }],
        source: { stage: 'context-plan', sectionKind: 'worldbook' }
      },
      {
        slot: 'currentStateProjection',
        text: '【RunningHub】本轮玩家指引：太千篇一律了 毫无创意',
        source: { stage: 'plugin', plugin: 'dsh-runninghub', name: 'auto-insert' }
      }
    ],
    source: {
      regenerationMaterials: {
        worldbookEntries: [
          { ref: 'wb:modern', text: '当前生效条目：现代写实文风' },
          { ref: 'wb:unchanged', text: '未变更但仍生效的常驻动态设定' }
        ]
      }
    }
  }

  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({ frame: currentFrame }),
      appendFrame: ({ messages }) => ({
        messages: messages.concat([
          textMsg('user', '【RunningHub】本轮玩家指引：太千篇一律了 毫无创意', {
            id: 'fg-frame-9',
            source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }
          })
        ]),
        receipt: { appended: true }
      }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook'])
    }
  })

  const session = makeFakeSession()
  const regenInput = textMsg('user', '太千篇一律了 毫无创意', {
    id: 'regen-input-9',
    source: { kind: 'plugin:dsh-tavern-regen', regenerationId: 'regen-op-3' }
  })

  await strategies.prepareStep({
    sessionId: 'session-test',
    chat: authoritativeChat,
    payload: { turn: 9, step: 1, messages: [regenInput], agent: { session } },
    decision: { kind: 'enter', messages: [regenInput] },
    requestId: 'req-9'
  })

  // 模拟 DSH surface 极度污染：含已禁用的「贾平凹」旧世界书、旧失败尾重复 user、未清重生成尝试、旧 foreground-frame、已删除楼层
  const dirtySurfaceMessages = [
    textMsg('system', '当前最新系统提示词', { id: 'sys-9', source: { kind: 'system-prompt' } }),
    textMsg('assistant', '【导演席已就绪】', { id: 'op-0', source: { kind: 'model', provider: 'dsh-tavern', model: 'character-card' } }),
    textMsg('user', '第一轮玩家指令', { id: 'u1', source: { kind: 'user' } }),
    textMsg('user', '<lorebook_activated>\n<write_style>文风要完全模仿作家贾平凹的文风</write_style>\n</lorebook_activated>', {
      id: 'old-wb-1',
      source: { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' }
    }),
    textMsg('user', '旧第一轮前台帧（含旧提示词）', {
      id: 'old-fg-1',
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }
    }),
    textMsg('assistant', '第一轮未编辑的过期正文', { id: 'a1-stale', source: { kind: 'model', provider: 'anthropic', model: 'claude' } }),
    // 已删除楼层的残留 foreground-frame
    textMsg('user', '已删除楼层的旧前台提示词', {
      id: 'deleted-fg',
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }
    }),
    // 失败尾遗留（类似 session-8333313d seq=225..229）
    textMsg('user', '太千篇一律了 毫无创意', { id: 'failed-tail-u', source: { kind: 'user' } }),
    textMsg('user', '<lorebook_activated>失败轮残留：贾平凹文风</lorebook_activated>', {
      id: 'failed-tail-wb',
      source: { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' }
    }),
    textMsg('user', '失败轮旧前景帧', {
      id: 'failed-tail-fg',
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }
    }),
    // 未清重生成尝试残留
    textMsg('user', '<lorebook_files_update>新增（2 条）：贾平凹；乡土文</lorebook_files_update>', {
      id: 'tavern-worldbook-skills:stale',
      source: { kind: 'plugin:dsh-tavern' }
    }),
    // 本轮输入与本轮新帧
    regenInput,
    textMsg('user', '【RunningHub】本轮玩家指引：太千篇一律了 毫无创意', {
      id: 'fg-frame-9',
      source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }
    })
  ]

  const projected = strategies.projectRequest({
    sessionId: 'session-test',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: dirtySurfaceMessages
  })

  assert.ok(projected, '应返回投影后的请求')
  const check = checkCleanPlayRequestInvariants(projected.messages)
  assert.equal(check.ok, true, `白名单不变量应全部通过，实际违规: ${check.violations.join(', ')}`)

  const fullText = projected.messages.map(m => m.content.map(b => b.text || '').join('')).join('\n')
  assert.equal(fullText.includes('贾平凹'), false, '已移除的「贾平凹」提示词绝不可出现在实际发送请求中')
  assert.equal(fullText.includes('过期正文'), false, '历史应使用 Chat 中已编辑后的正文')
  assert.equal(fullText.includes('第一轮已编辑后的权威正文'), true, '应保留 Chat 已编辑后的权威正文')
  assert.equal(fullText.includes('脚本注入的可见事件'), true, '应包含非隐藏 tavern-helper 消息')
  assert.equal(fullText.includes('隐藏脚本不应发送'), false, '隐藏脚本消息必须排除')
  assert.equal(fullText.includes('旧拒答正文不应发送'), false, '重生成目标旧正文必须排除')
  assert.equal(fullText.includes('已删除楼层的旧前台提示词'), false, '已删除楼层的残留帧必须排除')
  assert.equal(fullText.includes('未变更但仍生效的常驻动态设定'), true, '当轮自包含世界书应完整携带未变更但仍生效的虚拟世界书条目')
  assert.equal(fullText.includes('只写当前有效规则'), true, '当轮应自包含正文固定规则')

  // 本轮玩家输入只出现一次（绝不与失败尾重复）
  const playerInputs = projected.messages.filter(m => m.role === 'user' && m.source?.kind === 'user' && m.content[0]?.text === '太千篇一律了 毫无创意')
  assert.equal(playerInputs.length, 1, '本轮玩家输入只能出现一次')
})

test('单轮多步工具循环（step 1 → completeRequest → step 2）：前缀逐字节恒定且保留本轮 Anthropic 思考签名', async () => {
  const chat = {
    id: 'chat-tool-loop',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场白' },
      { role: 'user', turn: 2, messageUid: 'u1', text: '我推开书房门' },
      { role: 'assistant', turn: 2, messageUid: 'a1', text: '书房里弥漫着墨香。' },
      // 模拟普通发送时 appendPlayerInput 已提前将本轮输入落盘并建占位行
      { role: 'user', turn: 3, messageUid: 'u2', text: '查一下桌上的信件', source: { rpcId: 'rpc-3' } },
      { role: 'assistant', turn: 3, messageUid: 'a2-ph', placeholder: true, text: '' }
    ]
  }

  const frame = {
    kind: 'foreground',
    frameId: 'frame-3',
    operationId: 'op-3',
    turn: 3,
    userInput: { sourceText: '查一下桌上的信件', projectedText: '查一下桌上的信件' },
    contributions: [
      { slot: 'writingRules', text: '规则正文', source: { stage: 'context-plan', sectionKind: 'base' } }
    ],
    source: { regenerationMaterials: { worldbookEntries: [{ ref: 'wb:1', text: '书房设定' }] } }
  }

  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({ frame }),
      appendFrame: ({ messages }) => ({
        messages: messages.concat([
          textMsg('user', '本轮前景提示', { id: 'fg-3', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' } })
        ]),
        receipt: { appended: true }
      }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook'])
    }
  })

  const session = makeFakeSession()
  const turnInput = textMsg('user', '查一下桌上的信件', { id: 'in-3', source: { kind: 'user', rpcId: 'rpc-3' } })

  // Step 1
  await strategies.prepareStep({
    sessionId: 'session-test',
    chat,
    payload: { turn: 3, step: 1, messages: [turnInput], agent: { session } },
    decision: { kind: 'enter', messages: [turnInput] },
    requestId: 'rpc-3'
  })

  const req1 = strategies.projectRequest({
    sessionId: 'session-test',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: [
      textMsg('system', '系统提示词', { id: 'sys-1', source: { kind: 'system-prompt' } }),
      // 模拟历史里带着一个旧的 Anthropic 签名思考块（应被 Chat 投影彻底替换掉）
      {
        id: 'old-a1',
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '旧轮次思考' },
          { type: 'text', text: '书房里弥漫着墨香。' }
        ],
        source: {
          kind: 'model',
          provider: 'anthropic',
          model: 'claude-sonnet-4-5',
          replayState: { response: { api: 'anthropic-messages' }, blocks: [{ type: 'reasoning', thinkingSignature: 'old-sig' }, { type: 'text' }] }
        }
      },
      turnInput,
      textMsg('user', '本轮前景提示', { id: 'fg-3', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' } })
    ]
  })

  assert.ok(req1)
  // 历史轮次不带旧思考签名，且本轮玩家输入只出现 1 次（不会因已落盘 chat.messages 重复）
  assert.equal(req1.messages.some(m => m.content?.some?.(b => b.type === 'reasoning')), false)
  assert.equal(req1.messages.filter(m => m.role === 'user' && m.source?.kind === 'user' && m.content[0]?.text === '查一下桌上的信件').length, 1)

  // Step 1 完成触发 completeRequest（删除 stagedRequests，但不应清空 frozenTurnContexts）
  strategies.completeRequest(req1, true)

  // Step 2 进入工具循环
  await strategies.prepareStep({
    sessionId: 'session-test',
    chat,
    payload: { turn: 3, step: 2, messages: [], agent: { session } },
    decision: { kind: 'enter', messages: [] },
    requestId: 'rpc-3'
  })

  const step1AssistantCall = {
    id: 'step1-ai',
    role: 'assistant',
    content: [
      { type: 'reasoning', text: '本轮工具前思考' },
      { type: 'tool-call', id: 'call-1', name: 'query_lorebook', arguments: '{"query":"信件"}' }
    ],
    source: {
      kind: 'model',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      replayState: { response: { api: 'anthropic-messages' }, blocks: [{ type: 'reasoning', thinkingSignature: 'current-turn-sig' }, { type: 'tool-call' }] }
    }
  }
  const step1ToolResult = {
    id: 'step1-tool',
    role: 'tool',
    toolCallId: 'call-1',
    content: [{ type: 'text', text: '信件内容：密约' }]
  }

  const req2 = strategies.projectRequest({
    sessionId: 'session-test',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: [
      textMsg('system', '系统提示词', { id: 'sys-1', source: { kind: 'system-prompt' } }),
      turnInput,
      textMsg('user', '本轮前景提示', { id: 'fg-3', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' } }),
      step1AssistantCall,
      step1ToolResult
    ]
  })

  assert.ok(req2)
  // Step 2 的前缀与 Step 1 逐字节完全一致
  assert.deepEqual(req2.messages.slice(0, req1.messages.length), req1.messages)
  // 尾部完整保留本轮 tool-call 的思考签名与工具结果
  assert.equal(req2.messages.length, req1.messages.length + 2)
  assert.equal(req2.messages.at(-2).source?.replayState?.blocks?.[0]?.thinkingSignature, 'current-turn-sig')
  assert.equal(req2.messages.at(-1).toolCallId, 'call-1')
})

test('老存档压缩检查点兼容：无轮号旧总览含 <recent_transcript> 时精确退位不丢原文；权威 chat.compaction 优先', () => {
  const chat = {
    id: 'chat-legacy',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场' },
      { role: 'user', turn: 2, messageUid: 'u2', text: '第2轮输入' },
      { role: 'assistant', turn: 2, messageUid: 'a2', text: '第2轮正文' },
      { role: 'user', turn: 3, messageUid: 'u3', text: '第3轮输入' },
      { role: 'assistant', turn: 3, messageUid: 'a3', text: '第3轮正文' },
      { role: 'user', turn: 4, messageUid: 'u4', text: '第4轮输入' },
      { role: 'assistant', turn: 4, messageUid: 'a4', text: '第4轮正文' },
      { role: 'user', turn: 5, messageUid: 'u5', text: '第5轮输入' },
      { role: 'assistant', turn: 5, messageUid: 'a5', text: '第5轮正文' }
    ]
  }

  // 构造老存档 session：shadowedSeqs 覆盖到第 4 轮，但 checkpoint 末尾携带了最近 2 轮原文（第3、4轮）
  const session = makeFakeSession([
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '第2轮输入', { id: 'su2', source: { kind: 'user' } }) },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 2, message: textMsg('assistant', '第2轮正文', { id: 'sa2', source: { kind: 'model' } }) } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '第3轮输入', { id: 'su3', source: { kind: 'user' } }) },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 3, message: textMsg('assistant', '第3轮正文', { id: 'sa3', source: { kind: 'model' } }) } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '第4轮输入', { id: 'su4', source: { kind: 'user' } }) },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 4, message: textMsg('assistant', '第4轮正文', { id: 'sa4', source: { kind: 'model' } }) } },
    {
      type: 'compaction/summary',
      data: { compactionId: 'cmp-legacy', shadowedSeqs: [0, 1, 2, 3, 4, 5] }
    },
    {
      type: 'user/message',
      surfaceOp: { op: 'replace', startSeq: 0, endSeq: 5 },
      sourceEventSeqs: [0, 1, 2, 3, 4, 5],
      data: {
        id: 'cp-1',
        role: 'user',
        source: { kind: 'compact-checkpoint', compactionId: 'cmp-legacy' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          { type: 'text', text: '【前情总览】\n第2轮发生的事。' },
          { type: 'text', text: '<recent_transcript>\n最近 2 轮原文（未压缩，按时间顺序）\n\n[玩家]\n第3轮输入\n\n[正文]\n第3轮正文\n\n[玩家]\n第4轮输入\n\n[正文]\n第4轮正文\n</recent_transcript>' },
          { type: 'text', text: '</compacted-summary>' }
        ]
      }
    }
  ])

  const boundary = resolveHistoryCompactionBoundary({ chat, session })
  assert.equal(boundary.source, 'legacy-session')
  assert.equal(boundary.throughTurn, 2, '应从第4轮往前退 2 轮，精准截止在第2轮')

  const projected = projectChatHistoryMessages({ chat, session })
  const texts = projected.map(m => m.content.map(b => b.text).join('\n'))
  assert.equal(texts[0].includes('第2轮发生的事'), true, '应保留前情总览')
  assert.equal(texts[0].includes('<recent_transcript>'), false, '摘要中不重复夹带 recent_transcript')
  assert.equal(texts.some(t => t === '第2轮正文'), false, '已压缩的第2轮不再重复发送原文')
  assert.equal(texts.some(t => t === '第3轮正文'), true, '第3轮原文绝不可丢失')
  assert.equal(texts.some(t => t === '第4轮正文'), true, '第4轮原文绝不可丢失')
  assert.equal(texts.some(t => t === '第5轮正文'), true, '第5轮原文必须保留')

  // 存在权威 chat.compaction 时，完全优先使用 chat.compaction 并忽略 session
  const chatWithAuth = {
    ...chat,
    compaction: {
      version: 1,
      throughMessageUid: 'a3',
      throughTurn: 3,
      volumes: [{ id: 'v1', kind: 'volume', text: '【第 1–3 轮剧情摘要】\n权威摘要', throughTurn: 3 }]
    }
  }
  const authProjected = projectChatHistoryMessages({ chat: chatWithAuth, session })
  const authTexts = authProjected.map(m => m.content.map(b => b.text).join('\n'))
  assert.equal(authTexts[0].includes('权威摘要'), true)
  assert.equal(authTexts.some(t => t === '第3轮正文'), false)
  assert.equal(authTexts.some(t => t === '第4轮正文'), true)
})

test('源头修复：rewriteFailedTail 精准定位并清理原失败轮；流式救回正文不再因无 assistant/message 返回 unplaced', () => {
  // 场景 A：Turn 18 失败（seq 1..4 仍在 surface），Turn 19 重生成尝试在 seq 6..9
  const session = makeFakeSession([
    { type: 'turn/start', data: { turn: 18 } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '原失败输入', { id: 'u-18', source: { kind: 'user' } }) },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '旧世界书', { id: 'wb-18', source: { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' } }) },
    { type: 'turn/end', data: { turn: 18, reason: { kind: 'error', error: { message: 'content_filter' } } } },
    { type: 'turn/start', data: { turn: 19 } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '原失败输入', { id: 'regen-19', source: { kind: 'plugin:dsh-tavern-regen' } }) },
    { type: 'turn/end', data: { turn: 19, reason: { kind: 'max-tokens' } } }
  ])
  const eventStart = 4
  const priorFailed = lastFailedTurnBefore({ events: session.events, nodes: session.surface.nodes, eventStart })
  assert.equal(priorFailed, 18, '应定位到原失败轮 18 而不是重生成轮 19')

  applyRegenerationProjection(session, {
    kind: 'append-round',
    attemptEventStart: eventStart,
    failedTurn: priorFailed,
    storyTurn: 2,
    input: textMsg('user', '原失败输入', { id: 'tavern-regen-input:op1', source: { kind: 'user' } }),
    data: {
      turn: 2,
      step: 1,
      message: textMsg('assistant', '救回正文', { id: 'tavern-regen:op1', source: { kind: 'model', provider: 'p', model: 'm', tavernStoryTurn: 2 } })
    }
  })

  const visibleEvents = session.surface.nodes.map(seq => session.eventAt(seq))
  assert.equal(visibleEvents.some(e => e?.data?.id === 'wb-18'), false, '原失败轮的旧世界书必须已被清理')
  assert.equal(visibleEvents.some(e => e?.data?.id === 'u-18'), false, '原失败轮的旧输入必须已被清理')
  assert.equal(visibleEvents.filter(e => e?.type === 'user/message' && e?.data?.source?.kind === 'user').length, 1, '只保留 1 条干净的玩家输入')

  // 场景 B：已有正文重生成时，流式救回仅有尝试 user/message（无 assistant/message）
  const session2 = makeFakeSession([
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '指令', { id: 'u1', source: { kind: 'user' } }) },
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, step: 1, message: textMsg('assistant', '旧正文', { id: 'a1', source: { kind: 'model', provider: 'p', model: 'm' } }) } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '指令', { id: 'regen-2', source: { kind: 'plugin:dsh-tavern-regen' } }) },
    { type: 'user/message', surfaceOp: 'append', data: textMsg('user', '旧尝试前景帧', { id: 'fg-2', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' } }) },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'error', error: { message: 'content_filter' } } } }
  ])
  const plan = planRegenerationSurface({
    events: session2.events,
    nodes: session2.surface.nodes,
    oldAssistantSeq: 2,
    eventStart: 4,
    allowStreamedAttempt: true
  })
  const proj = regenerationProjection(plan, {
    turn: 1,
    step: 1,
    message: textMsg('assistant', '流式救回正文', { id: 'regen-a2', source: { kind: 'model', provider: 'p', model: 'm', tavernStoryTurn: 1 } })
  }, 'op-streamed')
  applyRegenerationProjection(session2, proj)
  const visible2 = session2.surface.nodes.map(seq => session2.eventAt(seq))
  assert.equal(visible2.some(e => e?.data?.id === 'fg-2'), false, '流式救回落位后旧尝试前景帧应一并被替换清理')
  assert.equal(visible2.some(e => e?.data?.id === 'regen-2'), false, '流式救回落位后旧 regen 载体应一并被替换清理')
  assert.equal(visible2.some(e => e?.type === 'assistant/message' && e?.data?.message?.content?.[0]?.text === '流式救回正文'), true)
})

test('回归 #1740：老存档长局在 createScopedMessages 稀疏消息下补齐缺失楼层，不丢失未压缩历史', async () => {
  const fullMessages = [
    { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场白' },
    { role: 'user', turn: 2, messageUid: 'u2', text: '第2轮输入' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '第2轮正文' },
    { role: 'user', turn: 3, messageUid: 'u3', text: '第3轮输入' },
    { role: 'assistant', turn: 3, messageUid: 'a3', text: '第3轮正文' },
    { role: 'user', turn: 4, messageUid: 'u4', text: '第4轮输入' },
    { role: 'assistant', turn: 4, messageUid: 'a4', text: '第4轮正文' },
    { role: 'user', turn: 5, messageUid: 'u5', text: '第5轮输入' },
    { role: 'assistant', turn: 5, messageUid: 'a5', text: '第5轮正文' }
  ]

  // 仅加载末尾第 5 轮（模拟 boundedHistory.read 返回的 sparse Proxy，旧压缩截止第 2 轮落在未加载空洞中）
  const sparseMessages = createScopedMessages(fullMessages.length, [
    [7, fullMessages[7]],
    [8, fullMessages[8]]
  ])
  const sparseChat = { id: 'chat-legacy-sparse', mode: 'story', messages: sparseMessages }

  const session = makeFakeSession([
    {
      type: 'user/message',
      surfaceOp: 'append',
      data: {
        id: 'cp-legacy-sparse',
        role: 'user',
        source: { kind: 'compact-checkpoint', compactionId: 'cmp-sparse' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          { type: 'text', text: '【第 1–2 轮剧情摘要】\n前两轮已压缩。' },
          { type: 'text', text: '</compacted-summary>' }
        ]
      }
    }
  ])

  // 1. 直接投影稀疏老存档时，锚点落在未加载空洞中，必须返回 null 作为安全兜底而非仅返回摘要
  const boundary = resolveHistoryCompactionBoundary({ chat: sparseChat, session })
  assert.equal(boundary.source, 'legacy-session-unanchored')
  assert.equal(boundary.cutIndex, -1)
  assert.equal(hasUnloadedChatRows(sparseMessages, 0), true)
  assert.equal(isUnloadedChatRow(sparseMessages[0]), true)
  assert.equal(isUnloadedChatRow({ stub: true }), true)
  assert.equal(isUnloadedChatRow(sparseMessages[7]), false)
  assert.equal(projectChatHistoryMessages({ chat: sparseChat, session }), null, '未加载空洞下不可静默丢弃未压缩历史')

  // 无压缩且 startIndex=0 但包含稀疏空洞时，同样必须返回 null
  assert.equal(projectChatHistoryMessages({ chat: sparseChat, session: makeFakeSession() }), null)

  // 2. 通过 foreground-orchestration-strategies 执行完整请求编排，验证强制从 startIndex=0 补齐并投影全部未压缩历史
  let requestedStartIndex = null
  let requestedMissingIndices = []
  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({
        frame: {
          kind: 'foreground',
          frameId: 'frame-sparse-6',
          operationId: 'op-sparse-6',
          turn: 6,
          userInput: { sourceText: '第6轮输入', projectedText: '第6轮输入' },
          contributions: [],
          source: {}
        }
      }),
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: false } }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook']),
      readRequestHistoryChat: async (_sessionId, currentChat, _sess, startIndex = 0) => {
        requestedStartIndex = startIndex
        const indices = []
        for (let i = startIndex; i < currentChat.messages.length; i += 1) {
          if (isUnloadedChatRow(currentChat.messages[i])) indices.push(i)
        }
        requestedMissingIndices = indices
        const merged = currentChat.messages.slice()
        for (const idx of indices) merged[idx] = fullMessages[idx]
        return { ...currentChat, messages: merged }
      }
    }
  })

  const currentInput = textMsg('user', '第6轮输入', { id: 'u6', source: { kind: 'user' } })
  await strategies.prepareStep({
    sessionId: 'session-test',
    chat: sparseChat,
    payload: { turn: 6, step: 1, messages: [currentInput], agent: { session } },
    decision: { kind: 'enter', messages: [currentInput] },
    requestId: 'req-sparse-6'
  })

  assert.equal(requestedStartIndex, 0, 'legacy-session-unanchored 且含稀疏空洞时必须从 0 补齐')
  assert.deepEqual(requestedMissingIndices, [0, 1, 2, 3, 4, 5, 6], '应识别所有稀疏空洞索引')

  const projectedRequest = strategies.projectRequest({
    sessionId: 'session-test',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: [
      textMsg('system', '系统提示词', { id: 'sys-6', source: { kind: 'system-prompt' } }),
      currentInput
    ]
  })

  const texts = projectedRequest.messages.map(m => m.content.map(b => b.text).join('\n'))
  assert.equal(texts.some(t => t.includes('前两轮已压缩')), true, '应包含旧压缩摘要')
  assert.equal(texts.some(t => t === '第2轮正文'), false, '已压缩的第2轮不应重复发送')
  assert.equal(texts.some(t => t === '第3轮正文'), true, '第3轮未压缩正文必须保留')
  assert.equal(texts.some(t => t === '第4轮正文'), true, '第4轮未压缩正文必须保留')
  assert.equal(texts.some(t => t === '第5轮正文'), true, '第5轮未压缩正文必须保留')
  assert.equal(texts.some(t => t === '第6轮输入'), true, '本轮输入必须保留')
})

test('稀疏消息收口：回溯退位不跨空洞误锚定、fillScopedMessages 保留局部标记、compaction/helper 具备稀疏防御', async () => {
  const fullMessages = [
    { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '开场白' },
    { role: 'user', turn: 2, messageUid: 'u2', text: '第2轮输入' },
    { role: 'assistant', turn: 2, messageUid: 'a2', text: '第2轮正文' },
    { role: 'user', turn: 3, messageUid: 'u3', text: '第3轮输入' },
    { role: 'assistant', turn: 3, messageUid: 'a3', text: '第3轮正文' },
    { role: 'user', turn: 4, messageUid: 'u4', text: '第4轮输入' },
    { role: 'assistant', turn: 4, messageUid: 'a4', text: '第4轮正文' },
    { role: 'user', turn: 5, messageUid: 'u5', text: '第5轮输入' },
    { role: 'assistant', turn: 5, messageUid: 'a5', text: '第5轮正文' }
  ]

  // 1. fillScopedMessages：部分补齐保持 isScopedMessages=true，全量补齐转为普通稠密数组
  const partial = createScopedMessages(fullMessages.length, [[7, fullMessages[7]], [8, fullMessages[8]]])
  assert.deepEqual(unloadedMessageIndices(partial, 5), [5, 6])
  const halfFilled = fillScopedMessages(partial, [[5, fullMessages[5]], [6, fullMessages[6]]])
  assert.equal(isScopedMessages(halfFilled), true, '前半段仍有空洞时必须保留 isScopedMessages 标记')
  assert.equal(hasUnloadedMessages(halfFilled, 5), false)
  assert.equal(hasUnloadedMessages(halfFilled, 0), true)

  const fullyFilled = fillScopedMessages(
    halfFilled,
    unloadedMessageIndices(halfFilled, 0).map(idx => [idx, fullMessages[idx]])
  )
  assert.equal(isScopedMessages(fullyFilled), false, '全量补齐后应转为普通稠密数组')
  assert.equal(hasUnloadedMessages(fullyFilled, 0), false)

  // 2. 老存档路径 B/C 回溯遇到空洞立即中止，不可跨过空洞误锚定到窗口前零散加载的旧楼层（例如 index 2）
  const scattered = createScopedMessages(fullMessages.length, [
    [2, fullMessages[2]], // 模拟 changed.indices 顺带加载的更早楼层
    [7, fullMessages[7]],
    [8, fullMessages[8]]
  ])
  const legacyWithRecentTranscript = makeFakeSession([
    { type: 'assistant/message', surfaceOp: 'append', data: { turn: 5, message: textMsg('assistant', '第5轮正文', { id: 'sa5', source: { kind: 'model' } }) } },
    { type: 'compaction/summary', data: { compactionId: 'cmp-gap', shadowedSeqs: [0] } },
    {
      type: 'user/message',
      surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 },
      sourceEventSeqs: [0],
      data: {
        id: 'cp-gap',
        role: 'user',
        source: { kind: 'compact-checkpoint', compactionId: 'cmp-gap' },
        content: [
          { type: 'text', text: '<compacted-summary>' },
          { type: 'text', text: STORY_SUMMARY_NOTE },
          { type: 'text', text: '【前情总览】\n早期摘要。' },
          { type: 'text', text: '<recent_transcript>\n最近 1 轮原文（未压缩，按时间顺序）\n\n[玩家]\n第5轮输入\n\n[正文]\n第5轮正文\n</recent_transcript>' },
          { type: 'text', text: '</compacted-summary>' }
        ]
      }
    }
  ])
  const gapBoundary = resolveHistoryCompactionBoundary({ chat: { messages: scattered }, session: legacyWithRecentTranscript })
  assert.equal(gapBoundary.cutIndex, -1, 'stepBackAssistantRounds 撞到空洞必须中止，不能跨空洞误锚定到第2轮')
  assert.equal(projectChatHistoryMessages({ chat: { messages: scattered }, session: legacyWithRecentTranscript }), null)

  // 3. chat-compaction 稀疏防御：不误删已有压缩、不误判 fullyRetained、拒绝在稀疏历史上执行压缩
  const compaction = {
    version: 1,
    throughMessageUid: 'a2',
    throughTurn: 2,
    volumes: [{ id: 'v1', kind: 'volume', text: '【第 1–2 轮剧情摘要】\n已压缩。', throughTurn: 2, throughMessageUid: 'a2' }]
  }
  const trimmedSparse = trimChatCompactionForTurn(compaction, null, partial)
  assert.equal(trimmedSparse?.volumes?.length, 1, '稀疏 remainingMessages 不可误将未加载楼层当成已删除而清空压缩')
  const trimmedByTurn = trimChatCompactionForTurn(compaction, 1, partial)
  assert.equal(trimmedByTurn, null, '显式传入 maxTurn 时仍应按 maxTurn 正常裁剪')

  assert.equal(chatHistoryFullyRetained({ chat: { messages: partial, compaction }, retainRounds: 10 }), false)
  await assert.rejects(
    () => compactChatHistory({ chat: { messages: partial, compaction }, streamSummary: async () => '摘要' }),
    /尚未完整加载/
  )

  // 4. helperMessagesComplete 对稀疏数组不再因 .some() 跳过空洞而误判为完整
  assert.equal(helperMessagesComplete(partial), false)
  assert.equal(helperMessagesComplete(fullyFilled), true)
})

test('连续玩家消息重生成：不得因后方重生成占位行误把前一条历史长文 pop 掉', () => {
  const longNovel = '原著正文：主角是徐军，女主是兰婶，儿子是小华。'
  const chat = {
    id: 'chat-double-user-regen',
    mode: 'story',
    regenInProgress: true,
    regenRecovery: {
      id: 'regen-double-user',
      targetMessageUid: 'msg-a1',
      unansweredTail: false
    },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'msg-g0', text: '【导演席已就绪】' },
      { role: 'user', turn: 2, messageUid: 'msg-u1-novel', text: longNovel },
      { role: 'user', turn: 3, messageUid: 'msg-u2-cmd', text: '生成五个不同的if线剧情或前传或续集，要有创意且不雷同。' },
      { role: 'assistant', turn: 5, messageUid: 'msg-a1', text: '', placeholder: true, regenerationDiscarded: true }
    ]
  }
  const currentInput = textMsg('user', '生成五个不同的if线剧情或前传或续集，要有创意且不雷同。', {
    id: 'regen-in',
    source: { kind: 'user' }
  })
  const history = projectChatHistoryMessages({
    chat,
    session: makeFakeSession(),
    currentTurn: 11,
    currentInputMessage: currentInput,
    rawUserText: '生成五个不同的if线剧情或前传或续集，要有创意且不雷同。'
  })
  assert.ok(Array.isArray(history))
  assert.equal(history.length, 2, '应保留开场白与前一条原著长文')
  assert.equal(history[0].role, 'assistant')
  assert.equal(history[1].role, 'user')
  assert.equal(history[1].content[0].text, longNovel, '前一条连续玩家长文必须完整保留')

  // 普通新回合中存在连续两条 user（即便文本相同、或仅后接空输入续写占位行），也不得误删前一条已提交历史
  const normalChat = {
    id: 'chat-double-user-normal',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'msg-g0', text: '【导演席已就绪】' },
      { role: 'user', turn: 2, messageUid: 'msg-u1-novel', text: longNovel },
      { role: 'user', turn: 3, messageUid: 'msg-u2-cmd', text: '本轮指令', placeholder: true, source: { rpcId: 'rpc-3' } },
      { role: 'assistant', turn: 3, messageUid: 'msg-a2-ph', text: '', placeholder: true }
    ]
  }
  const normalHistory = projectChatHistoryMessages({
    chat: normalChat,
    session: makeFakeSession(),
    currentTurn: 3,
    currentInputMessage: textMsg('user', '本轮指令', { id: 'in-3', source: { kind: 'user', rpcId: 'rpc-3' } }),
    rawUserText: '本轮指令'
  })
  assert.equal(normalHistory.length, 2)
  assert.equal(normalHistory[1].content[0].text, longNovel)

  // 连续发两条文本完全相同的 user（前一条已提交，后一条本轮 placeholder）：前一条历史仍完整保留
  const sameTextChat = {
    id: 'chat-same-text-double-user',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'msg-g0', text: '【导演席已就绪】' },
      { role: 'user', turn: 2, messageUid: 'msg-u1', text: '继续' },
      { role: 'user', turn: 3, messageUid: 'msg-u2', text: '继续', placeholder: true, source: { rpcId: 'rpc-4' } },
      { role: 'assistant', turn: 3, messageUid: 'msg-a2-ph', text: '', placeholder: true }
    ]
  }
  const sameTextHistory = projectChatHistoryMessages({
    chat: sameTextChat,
    session: makeFakeSession(),
    currentTurn: 3,
    currentInputMessage: textMsg('user', '继续', { id: 'in-4', source: { kind: 'user', rpcId: 'rpc-4' } }),
    rawUserText: '继续'
  })
  assert.equal(sameTextHistory.length, 2)
  assert.equal(sameTextHistory[1].content[0].text, '继续')

  // 仅后接空输入续写占位行时，前一条已提交 user 也不得被误删
  const continuePlaceholderChat = {
    id: 'chat-empty-continue-placeholder',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'msg-g0', text: '【导演席已就绪】' },
      { role: 'user', turn: 2, messageUid: 'msg-u1-novel', text: longNovel },
      { role: 'assistant', turn: 3, messageUid: 'msg-a2-ph', text: '', placeholder: true }
    ]
  }
  const continueHistory = projectChatHistoryMessages({
    chat: continuePlaceholderChat,
    session: makeFakeSession(),
    currentTurn: 3,
    currentInputMessage: textMsg('user', '', { id: 'in-5', source: { kind: 'user', rpcId: 'rpc-5' } }),
    rawUserText: ''
  })
  assert.equal(continueHistory.length, 2)
  assert.equal(continueHistory[1].content[0].text, longNovel)
})

test('前台投影去重与固定前缀一致的 card_system_update，同时保留真实更新、保序与缺失兜底（#1808）', () => {
  const prompt = 'Keep the narrator concise.'
  const systemText = cardSystemPromptText(prompt)
  const makePrefixSession = (prefixText) => {
    const prefix = textMsg('user', prefixText, {
      id: 'tavern-session-prefix:repro',
      source: { kind: 'plugin:dsh-tavern', form: 'session-prefix' }
    })
    return makeFakeSession([{ type: 'user/message', data: prefix, surfaceOp: 'append' }])
  }
  const makeFrame = (systemPromptText, extraContributions = []) => ({
    kind: 'foreground',
    frameId: 'f-1808',
    turn: 1,
    operationId: 'op-1808',
    source: { card: { systemPromptText } },
    contributions: [
      { slot: 'writingRules', text: '保持叙事克制', source: { stage: 'context-plan', sectionKind: 'base' } },
      ...extraContributions
    ]
  })
  const stageFromKeepOffSurface = (frame) => createForegroundFrameSessionAdapter({ id: () => 'repro' })
    .append({ messages: [], frame, step: 1, session: null }).messages

  // 1. 普通续写：固定前缀与当前帧一致且已在 system 消息中，应去重 card-system-prompt-update，保留正文固定规则
  {
    const session = makePrefixSession(systemText)
    const frame = makeFrame(prompt)
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const staged = {}
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', `前置设定\n\n${systemText}`, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      staged,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(output.filter(m => m.source?.form === 'card-system-prompt-update').length, 0)
    assert.equal(output.filter(m => m.source?.form === 'writing-rules').length, 1)

    // 同轮工具续步（step > 1）复用冻结前缀，不重新引入冗余更新
    const step2 = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', `前置设定\n\n${systemText}`, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } }),
        textMsg('assistant', 'calling tool', { source: { kind: 'model' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      staged,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(step2.filter(m => m.source?.form === 'card-system-prompt-update').length, 0)
    assert.equal(step2.at(-1).role, 'assistant')
  }

  // 2. 当前轮重生成同样省去冗余更新
  {
    const session = makePrefixSession(systemText)
    const frame = makeFrame(prompt)
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', systemText, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'plugin:dsh-tavern-regen', regenerationId: 'regen-1' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(output.filter(m => m.source?.form === 'card-system-prompt-update').length, 0)
  }

  // 3. 旧式中文标题【人物卡系统提示】同样识别并去重
  {
    const legacyPrefix = `【人物卡系统提示】\n${prompt}`
    const session = makePrefixSession(legacyPrefix)
    const frame = makeFrame(prompt)
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', legacyPrefix, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(output.filter(m => m.source?.form === 'card-system-prompt-update').length, 0)
  }

  // 4. 热改卡提示词：保留真实更新且不改变其在上下文中的原有位置
  {
    const session = makePrefixSession(systemText)
    const frame = makeFrame('Be dramatic and lyrical.', [
      { slot: 'currentStateProjection', text: '当前在图书馆', source: { stage: 'plugin', name: 'state' } }
    ])
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', systemText, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext
    })
    const forms = output.map(m => m.source?.form).filter(Boolean)
    assert.deepEqual(forms, ['writing-rules', 'card-system-prompt-update', 'foreground-frame'])
  }

  // 5. 清空卡提示词：保留撤回消息
  {
    const session = makePrefixSession(systemText)
    const frame = makeFrame('')
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', systemText, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext
    })
    const updates = output.filter(m => m.source?.form === 'card-system-prompt-update')
    assert.equal(updates.length, 1)
    assert.match(updates[0].content[0].text, /empty|Discard earlier versions/)
  }

  // 6. 存档有固定快照但本次 system 缺固定段：必须保留更新以免漏掉唯一提示
  {
    const session = makePrefixSession(systemText)
    const frame = makeFrame(prompt)
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const output = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', 'Only base system prompt without card_system', { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(output.filter(m => m.source?.form === 'card-system-prompt-update').length, 1)
  }

  // 7. 缺少 session 或固定快照、或待发更新 trace 与正文不一致时：保留更新
  {
    const frame = makeFrame(prompt)
    const stagedTurnContext = stageFromKeepOffSurface(frame)
    const withoutSession = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', systemText, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session: null,
      frame,
      turn: 1,
      stagedTurnContext
    })
    assert.equal(withoutSession.filter(m => m.source?.form === 'card-system-prompt-update').length, 1)

    const session = makePrefixSession(systemText)
    const tampered = stagedTurnContext.map(m => m.source?.form === 'card-system-prompt-update'
      ? { ...m, content: [{ type: 'text', text: '<card_system_update>\nTampered body\n</card_system_update>' }] }
      : m)
    const withMismatch = projectChatBackedPlayMessages({
      messages: [
        textMsg('system', systemText, { source: { kind: 'system-prompt' } }),
        textMsg('user', 'Continue.', { source: { kind: 'user' } })
      ],
      chat: { messages: [] },
      session,
      frame,
      turn: 1,
      stagedTurnContext: tampered
    })
    assert.equal(withMismatch.filter(m => m.source?.form === 'card-system-prompt-update').length, 1)
  }
})

test('开场白与普通楼层回放优先使用经 promptOnly 正则投影后的 text（#1804）', () => {
  const extensions = {
    regexScripts: [
      {
        id: 'hide-mvu-status',
        name: '隐藏模型历史中的状态入口',
        findRegex: '/\\n*<mvu-status\\s*\\/>/g',
        replaceString: '',
        placement: [2],
        enabled: true,
        markdownOnly: false,
        promptOnly: true,
        runOnEdit: false
      }
    ]
  }
  const opening = projectOpeningGreeting({
    card: { name: '测试角色' },
    choices: [{ id: 'primary', text: '雨夜的咖啡馆灯光昏黄。\n\n<mvu-status/>' }],
    openingId: 'primary',
    macroState: {},
    extensions,
    usesMvu: true,
    timestamp: 1000
  })

  assert.ok(opening.row)
  assert.equal(opening.row.projectionText.includes('<mvu-status/>'), true, 'projectionText 保留正则前文本')
  assert.equal(opening.row.text.includes('<mvu-status/>'), false, 'text 已过 promptOnly 正则')
  assert.equal(frozenHistoryProse(opening.row), opening.row.text)

  const history = projectChatHistoryMessages({
    chat: {
      id: 'chat-opening-regex',
      mode: 'story',
      messages: [
        opening.row,
        { role: 'user', turn: 2, messageUid: 'u1', text: '我推开门。' },
        {
          role: 'assistant',
          turn: 2,
          messageUid: 'a1',
          sourceText: '门铃清脆地响了一声。\n\n<mvu-status/>',
          projectionText: '门铃清脆地响了一声。\n\n<mvu-status/>',
          text: '门铃清脆地响了一声。'
        }
      ]
    },
    session: makeFakeSession(),
    currentTurn: 3
  })

  assert.equal(history.length, 3)
  assert.equal(history[0].content[0].text.includes('<mvu-status/>'), false, '开场白回放不应包含已被 promptOnly 正则隐藏的 <mvu-status/>')
  assert.equal(history[0].content[0].text, '雨夜的咖啡馆灯光昏黄。')
  assert.equal(history[2].content[0].text.includes('<mvu-status/>'), false, '普通回复回放同样应使用已过 promptOnly 正则的 text')
  assert.equal(history[2].content[0].text, '门铃清脆地响了一声。')
})

test('回归 #1842：完整加载历史中压缩截止消息缺失时按 throughTurn 恢复截断，保留分页空洞回退与边界助手注入', () => {
  const compaction = {
    version: 1,
    throughTurn: 2,
    throughMessageUid: 'gone-a2',
    volumes: [{
      id: 'v1',
      kind: 'volume',
      throughTurn: 2,
      text: '【第1–2轮摘要】已经压缩过的甲事件'
    }]
  }

  // 1. 最小复现：完整加载历史中第 2 轮截止消息缺失，不重复携带第 1 轮已压缩原文
  const fullChat = {
    messages: [
      { role: 'assistant', turn: 1, messageUid: 'old-a1', text: '已经压缩过的甲事件' },
      { role: 'user', turn: 3, messageUid: 'new-u3', text: '新行动' },
      { role: 'assistant', turn: 3, messageUid: 'new-a3', text: '第3轮新正文' }
    ],
    compaction
  }
  const fullBoundary = resolveHistoryCompactionBoundary({ chat: fullChat })
  assert.equal(fullBoundary.cutIndex, 0)
  assert.equal(fullBoundary.startIndex, 1)
  assert.deepEqual(
    projectChatHistoryMessages({ chat: fullChat }).map(message => message.id),
    ['tavern-compaction:v1', 'new-u3', 'new-a3']
  )

  // 2. 分页空洞保护：同一批消息加入未加载占位后，保持 cutIndex = -1 并返回 null 交给补齐流程
  const sparseChat = {
    messages: createScopedMessages(4, [
      [0, fullChat.messages[0]],
      [2, fullChat.messages[1]],
      [3, fullChat.messages[2]]
    ]),
    compaction
  }
  const sparseBoundary = resolveHistoryCompactionBoundary({ chat: sparseChat })
  assert.equal(sparseBoundary.cutIndex, -1)
  assert.equal(projectChatHistoryMessages({ chat: sparseChat }), null)

  // 3. 边界可见助手注入保护：截止轮与下一轮之间的可见 tavern-helper（含无 turn 或同 turn）不被误裁
  const helperChat = {
    messages: [
      { role: 'assistant', turn: 1, messageUid: 'old-a1', text: '第1轮正文' },
      { role: 'tavern-helper', tavernRole: 'assistant', messageUid: 'old-h1', text: '第1轮后的旧注入' },
      { role: 'user', turn: 2, messageUid: 'old-u2', text: '第2轮输入（正文已缺失）' },
      { role: 'tavern-helper', tavernRole: 'assistant', messageUid: 'after-cut-h', text: '截止轮之后的可见助手注入' },
      { role: 'tavern-helper', tavernRole: 'assistant', turn: 2, messageUid: 'after-cut-h-turn', text: '带轮号的可见助手注入' },
      { role: 'user', turn: 3, messageUid: 'new-u3', text: '第3轮输入' },
      { role: 'assistant', turn: 3, messageUid: 'new-a3', text: '第3轮正文' }
    ],
    compaction
  }
  assert.deepEqual(
    projectChatHistoryMessages({ chat: helperChat }).map(message => message.id),
    ['tavern-compaction:v1', 'after-cut-h', 'after-cut-h-turn', 'new-u3', 'new-a3']
  )

  // 4. 精确 UID 始终优先于 throughTurn
  const uidPriorityChat = {
    messages: [
      { role: 'assistant', turn: 1, messageUid: 'exact-cut', text: '精确截止消息' },
      { role: 'assistant', turn: 2, messageUid: 'after-exact', text: '紧随其后的消息' },
      { role: 'assistant', turn: 3, messageUid: 'new-a3', text: '第3轮正文' }
    ],
    compaction: { ...compaction, throughMessageUid: 'exact-cut' }
  }
  assert.deepEqual(
    projectChatHistoryMessages({ chat: uidPriorityChat }).map(message => message.id),
    ['tavern-compaction:v1', 'after-exact', 'new-a3']
  )
})

test('回落安全网：稀疏投影返回 null 时剔除隐藏/被覆盖/墓碑旧记录，且 step>1 缺失 frozenTurnContexts 时重新水合权威历史', async () => {
  const sparseChat = {
    id: 'chat-fallback-leak',
    mode: 'story',
    suppressedDshTurns: [3],
    regeneratedDshTurns: [4],
    hiddenDshErrorTurns: [5],
    messages: createScopedMessages(6, [
      [2, { role: 'user', turn: 2, messageUid: 'u-hidden', text: '被隐藏的玩家私密指令', tavernHidden: true }],
      [3, { role: 'assistant', turn: 2, messageUid: 'a-hidden', text: '被隐藏的旧楼层正文', tavernHidden: true }],
      [4, { role: 'user', turn: 6, messageUid: 'u-visible', text: '继续' }],
      [5, { role: 'assistant', turn: 6, messageUid: 'a-visible', text: '第6轮可见正文' }]
    ])
  }

  // 1. 直接验证 sanitizeFallbackPlayMessages：剔除隐藏/被抑制/重生成残留/墓碑，保留可见楼层与当前输入
  const dirtySurface = [
    textMsg('system', '系统提示词', { id: 'sys-1', source: { kind: 'system-prompt' } }),
    textMsg('user', '被隐藏的玩家私密指令', { id: 'u-hidden', source: { kind: 'user' } }),
    textMsg('assistant', '被隐藏的旧楼层正文', { id: 'a-hidden', turn: 2, source: { kind: 'model', tavernStoryTurn: 2 } }),
    textMsg('assistant', '已删除/抑制的第3轮拒答', { id: 'a-suppressed', turn: 3, source: { kind: 'model', tavernStoryTurn: 3 } }),
    textMsg('assistant', '已重生成覆盖的第4轮旧正文', { id: 'a-regen-old', turn: 4, source: { kind: 'model', tavernStoryTurn: 4 } }),
    textMsg('assistant', '已隐藏报错的第5轮', { id: 'a-err', turn: 5, source: { kind: 'model', tavernStoryTurn: 5 } }),
    textMsg('user', '残留重生成标记', { id: 'regen-residual', source: { kind: 'plugin:dsh-tavern-regen' } }),
    textMsg('user', '', { id: 'tombstone-1', source: { kind: 'plugin:dsh-tavern-failed-turn-cleanup' } }),
    textMsg('user', '继续', { id: 'u-visible', source: { kind: 'user' } }),
    textMsg('assistant', '第6轮可见正文', { id: 'a-visible', turn: 6, source: { kind: 'model', tavernStoryTurn: 6 } }),
    textMsg('user', '第7轮新输入', { id: 'u-current', source: { kind: 'user' } })
  ]
  const sanitized = sanitizeFallbackPlayMessages(dirtySurface, sparseChat)
  assert.deepEqual(
    sanitized.map(m => m.id),
    ['sys-1', 'u-visible', 'a-visible', 'u-current']
  )

  // 2. 端到端验证：readRequestHistoryChat 失败导致回落时，projectRequest 不泄漏上述旧记录
  const fallbackStrategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({
        frame: {
          kind: 'foreground',
          frameId: 'frame-fb-7',
          operationId: 'op-fb-7',
          turn: 7,
          userInput: { sourceText: '第7轮新输入', projectedText: '第7轮新输入' },
          contributions: [],
          source: {}
        }
      }),
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: false } }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook']),
      readRequestHistoryChat: async () => { throw new Error('simulated slice read failure') }
    }
  })

  const currentInput = textMsg('user', '第7轮新输入', { id: 'u-current', source: { kind: 'user' } })
  await fallbackStrategies.prepareStep({
    sessionId: 'session-fb',
    chat: sparseChat,
    payload: { turn: 7, step: 1, messages: [currentInput], agent: { session: makeFakeSession() } },
    decision: { kind: 'enter', messages: [currentInput] },
    requestId: 'req-fb-7'
  })
  const fbRequest = fallbackStrategies.projectRequest({
    sessionId: 'session-fb',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: dirtySurface
  })
  const fbJoined = fbRequest.messages.map(m => m.content.map(b => b.text).join('\n')).join('\n')
  assert.doesNotMatch(fbJoined, /被隐藏的玩家私密指令|被隐藏的旧楼层正文|已删除\/抑制的第3轮拒答|已重生成覆盖的第4轮旧正文|已隐藏报错的第5轮|残留重生成标记/)
  assert.match(fbJoined, /第6轮可见正文/)
  assert.match(fbJoined, /第7轮新输入/)

  // 3. step > 1 时 frozenTurnContexts 丢失（如进程重启后继续同轮）：重新水合权威 chat 而不回落泄漏原生 surface
  const cleanChat = {
    id: 'chat-step2-rehydrate',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, messageUid: 'g0', text: '权威开场白' },
      { role: 'user', turn: 2, messageUid: 'u-2', text: '被隐藏输入', tavernHidden: true },
      { role: 'assistant', turn: 2, messageUid: 'a-2', text: '被隐藏回复', tavernHidden: true },
      { role: 'user', turn: 3, messageUid: 'u-3', text: '第3轮有效输入' },
      { role: 'assistant', turn: 3, messageUid: 'a-3', text: '第3轮有效正文' }
    ]
  }
  const step2Strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => { throw new Error('step 2 should not call prepareTurn') },
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: false } }),
      recordFrame() {},
      visibleTools: async () => ['query_lorebook'],
      controlledToolNames: new Set(['query_lorebook'])
    }
  })
  const step2Input = textMsg('user', '第4轮输入', { id: 'u-4', source: { kind: 'user' } })
  const toolCallMsg = {
    id: 'tc-4-1',
    role: 'assistant',
    content: [{ type: 'tool-call', id: 'call-1', name: 'query_lorebook', arguments: '{}' }],
    source: { kind: 'model' }
  }
  const toolResMsg = {
    id: 'tr-4-1',
    role: 'tool',
    toolCallId: 'call-1',
    content: [{ type: 'text', text: '工具返回结果' }]
  }
  await step2Strategies.prepareStep({
    sessionId: 'session-step2',
    chat: cleanChat,
    payload: { turn: 4, step: 2, messages: [step2Input, toolCallMsg, toolResMsg], agent: { session: makeFakeSession() } },
    decision: { kind: 'enter', messages: [step2Input, toolCallMsg, toolResMsg] },
    requestId: 'req-step2'
  })
  const step2Req = step2Strategies.projectRequest({
    sessionId: 'session-step2',
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    messages: [
      textMsg('system', '系统提示词', { id: 'sys-2', source: { kind: 'system-prompt' } }),
      textMsg('user', '已被删掉的旧轮输入', { id: 'deleted-u', source: { kind: 'user' } }),
      textMsg('assistant', '已被删掉的旧轮拒答', { id: 'deleted-a', source: { kind: 'model' } }),
      textMsg('assistant', '被隐藏回复', { id: 'a-2', source: { kind: 'model' } }),
      step2Input,
      toolCallMsg,
      toolResMsg
    ]
  })
  const step2Wire = JSON.stringify(step2Req.messages)
  assert.doesNotMatch(step2Wire, /已被删掉的旧轮输入|已被删掉的旧轮拒答|被隐藏输入|被隐藏回复/)
  assert.match(step2Wire, /权威开场白/)
  assert.match(step2Wire, /第3轮有效正文/)
  assert.match(step2Wire, /工具返回结果/)
})

test('回归 #1922：activeWorldbook 仅有合并文本时，去重已包含的动态世界书条目且保留未包含条目与边界安全', () => {
  const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1

  // 1. 合并文本含单行、多行及多段条目（含 CRLF 换行），不应与 regenerationMaterials.worldbookEntries 重复追加
  const frameMerged = {
    kind: 'foreground',
    frameId: 'frame-1922-merged',
    operationId: 'op-1922-1',
    turn: 5,
    contributions: [
      {
        slot: 'activeWorldbook',
        text: '<lorebook_activated>\r\n动态状态：雨夜客栈\r\n当前体力：80\r\n\r\n多段设定第一段\r\n\r\n多段设定第二段\r\n\r\n关于书房的传闻由来已久。\r\n\r\n书房\r\n</lorebook_activated>',
        source: { stage: 'context-plan', sectionKind: 'world-book' }
      }
    ],
    source: {
      regenerationMaterials: {
        worldbookEntries: [
          { ref: 'wb:status', text: '动态状态：雨夜客栈\n当前体力：80' },
          { ref: 'wb:multi', text: '多段设定第一段\n\n多段设定第二段' },
          { ref: 'wb:study-dup', text: '书房' },
          { ref: 'wb:only-virtual', text: '仅存在于虚拟状态的常驻动态设定' }
        ]
      }
    }
  }

  const projectedMerged = projectSelfContainedTurnContext({ frame: frameMerged, turnContextMessages: [] })
  const wbMessage = projectedMerged.find(m => m.source?.form === 'worldbook-snapshot')
  assert.ok(wbMessage, '应生成 worldbook-snapshot 消息')
  const wbText = wbMessage.content[0].text
  assert.equal(wbText.startsWith('<lorebook_activated>\n'), true, 'CRLF 包裹的 lorebook_activated 应正常解包不嵌套')
  assert.equal(countOccurrences(wbText, '<lorebook_activated>'), 1, '不应嵌套 <lorebook_activated> 标签')
  assert.equal(countOccurrences(wbText, '动态状态：雨夜客栈\n当前体力：80'), 1, '已包含的多行动态条目不应重复追加')
  assert.equal(countOccurrences(wbText, '多段设定第一段\n\n多段设定第二段'), 1, '已包含的多段动态条目不应重复追加')
  assert.equal(countOccurrences(wbText, '\n\n书房\n'), 1, '前文句内命中且后文独立成段的条目应识别为已包含')
  assert.equal(countOccurrences(wbText, '仅存在于虚拟状态的常驻动态设定'), 1, '仅存在于 regenerationMaterials.worldbookEntries 的条目必须保留')

  // 2. 段落边界保护：短词/子串或非独立段落行不得被误判为已包含
  const frameBoundary = {
    kind: 'foreground',
    frameId: 'frame-1922-boundary',
    operationId: 'op-1922-2',
    turn: 6,
    contributions: [
      {
        slot: 'activeWorldbook',
        text: '<lorebook_constant>\n主角走进书房拿起了桌上的信件。\n\n【地点列表】\n客厅\n花园\n</lorebook_constant>',
        source: { stage: 'context-plan', sectionKind: 'world-book' }
      }
    ],
    source: {
      regenerationMaterials: {
        worldbookEntries: [
          { ref: 'wb:short-inline', text: '书房' },
          { ref: 'wb:line-in-block', text: '客厅' },
          { ref: 'wb:prefix-inline', text: '主角走进书房' }
        ]
      }
    }
  }

  const projectedBoundary = projectSelfContainedTurnContext({ frame: frameBoundary, turnContextMessages: [] })
  const boundaryText = projectedBoundary.find(m => m.source?.form === 'worldbook-snapshot').content[0].text
  assert.match(boundaryText, /\n\n书房\n\n/, '句内短词不得误杀独立虚拟条目')
  assert.match(boundaryText, /\n\n客厅\n\n/, '多行段落内部单行不得误杀独立虚拟条目')
  assert.match(boundaryText, /\n\n主角走进书房\n<\/lorebook_activated>$/, '前缀子串不得误杀独立虚拟条目')

  // 3. 结构化 item.entries 存在时，不因某条目内含同名段落而误杀另一条不同 ref 的虚拟条目
  const frameStructured = {
    kind: 'foreground',
    frameId: 'frame-1922-structured',
    operationId: 'op-1922-3',
    turn: 7,
    contributions: [
      {
        slot: 'activeWorldbook',
        text: '<lorebook_activated>\n第一段\n\n书房\n\n第三段\n</lorebook_activated>',
        entries: [{ ref: 'wb:chapter', text: '第一段\n\n书房\n\n第三段' }],
        source: { stage: 'context-plan', sectionKind: 'world-book' }
      }
    ],
    source: {
      regenerationMaterials: {
        worldbookEntries: [
          { ref: 'wb:chapter', text: '第一段\n\n书房\n\n第三段' },
          { ref: 'wb:study-separate', text: '书房' }
        ]
      }
    }
  }

  const projectedStructured = projectSelfContainedTurnContext({ frame: frameStructured, turnContextMessages: [] })
  const structuredText = projectedStructured.find(m => m.source?.form === 'worldbook-snapshot').content[0].text
  assert.equal(countOccurrences(structuredText, '第一段\n\n书房\n\n第三段'), 1, '同 ref 条目不应重复')
  assert.match(structuredText, /第三段\n\n书房\n<\/lorebook_activated>$/, '不同 ref 的独立虚拟条目不应被结构化条目内部段落误杀')
})

test('frozen and rebuilt requests retain all admitted input and steering around the tool exchange', () => {
  const player = (id, attachment) => ({
    ...textMsg('user', id, { id, source: { kind: 'user', rpcId: id } }),
    content: [{ type: 'text', text: id }, { type: 'file', attachment: { attachmentId: attachment } }]
  })
  const first = player('first', 'a')
  const together = player('together', 'b')
  const steer = player('steer', 'c')
  const toolCall = { id: 'call', role: 'assistant', content: [{ type: 'tool-call', name: 'read', id: 'read', arguments: '{}' }] }
  const result = textMsg('tool', 'result', { id: 'result' })
  const chat = { messages: [{ role: 'assistant', greeting: true, text: 'opening', messageUid: 'opening' }] }
  const staged = { firstInputIds: ['first', 'together'] }
  const before = projectChatBackedPlayMessages({ chat, staged, turn: 2, messages: [first, together] })
  assert.deepEqual(before.map(message => message.id), ['opening', 'first', 'together'])
  const messages = [first, together, toolCall, result, steer]
  for (const context of [staged, { firstInputIds: staged.firstInputIds }]) {
    const request = projectChatBackedPlayMessages({ chat, staged: context, turn: 2, messages })
    assert.deepEqual(request, [...before, toolCall, result, steer])
  }
})
