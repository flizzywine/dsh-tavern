import test from 'node:test'
import assert from 'node:assert/strict'
import { createGameplayApi } from '../tavern-plugin/lib/gameplay-api.js'
import {
  parsePlayCliArgs,
  renderPlayHelp,
  resolveReplayTarget,
  extractReplayTurnSnapshot,
  buildReplayComparison,
  formatReplayReportText,
  runPlayCommand,
} from '../bin/play-cli.mjs'

test('parsePlayCliArgs parses replay options and help documents play replay', () => {
  const opts = parsePlayCliArgs([
    'replay',
    'chat-12345',
    '--turn', '3',
    '--title', '自定义复现标题',
    '--cleanup',
    '--timeout', '90',
    '--poll-ms', '80',
    '--json',
  ])
  assert.equal(opts.subcommand, 'replay')
  assert.deepEqual(opts.positionals, ['chat-12345'])
  assert.equal(opts.turn, 3)
  assert.equal(opts.title, '自定义复现标题')
  assert.equal(opts.cleanup, true)
  assert.equal(opts.timeoutSec, 90)
  assert.equal(opts.pollMs, 80)
  assert.equal(opts.json, true)

  const help = renderPlayHelp()
  assert.match(help, /dsh-tavern play replay <chatId>/)
  assert.match(help, /--cleanup/)
})

test('resolveReplayTarget locates latest turn, explicit turn, and N=1 greeting fork point', () => {
  // Case A: standard DSH Tavern chat where greeting is turn=1, player rounds are turn=2, 3
  const chatTurn1Greeting = {
    id: 'chat-a',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '欢迎来到星港酒馆。' },
      { role: 'user', text: '推开木门走进吧台' },
      { role: 'assistant', turn: 2, text: '酒保抬头看了你一眼。' },
      { role: 'user', text: '点一杯麦酒并打听消息' },
      { role: 'assistant', turn: 3, text: '他压低声音说起了昨晚的事。' },
    ],
  }
  const latestA = resolveReplayTarget(chatTurn1Greeting)
  assert.equal(latestA.turn, 3)
  assert.equal(latestA.roundIndex, 2)
  assert.equal(latestA.userInput, '点一杯麦酒并打听消息')
  assert.equal(latestA.forkMessageIndex, 2)
  assert.equal(latestA.forkTurn, 2)
  assert.equal(latestA.forkIsGreeting, false)

  const turn2A = resolveReplayTarget(chatTurn1Greeting, 2)
  assert.equal(turn2A.turn, 2)
  assert.equal(turn2A.userInput, '推开木门走进吧台')
  assert.equal(turn2A.forkMessageIndex, 0)
  assert.equal(turn2A.forkIsGreeting, true)

  // Passing --turn 1 when greeting is turn=1 and first player round is turn=2 falls back to first player round
  const turn1FallbackA = resolveReplayTarget(chatTurn1Greeting, 1)
  assert.equal(turn1FallbackA.turn, 2)
  assert.equal(turn1FallbackA.userInput, '推开木门走进吧台')
  assert.equal(turn1FallbackA.forkMessageIndex, 0)
  assert.equal(turn1FallbackA.forkIsGreeting, true)

  // Case B: greeting is turn=0, player rounds are turn=1, 2
  const chatTurn0Greeting = {
    id: 'chat-b',
    messages: [
      { role: 'assistant', greeting: true, turn: 0, text: '开场白' },
      { role: 'user', turn: 1, text: '第一轮输入' },
      { role: 'assistant', turn: 1, text: '第一轮回复' },
      { role: 'user', turn: 2, text: '第二轮输入', tavernHidden: false },
      { role: 'assistant', turn: 2, text: '占位', placeholder: true },
      { role: 'assistant', turn: 2, text: '第二轮回复' },
    ],
  }
  const turn1B = resolveReplayTarget(chatTurn0Greeting, 1)
  assert.equal(turn1B.turn, 1)
  assert.equal(turn1B.userInput, '第一轮输入')
  assert.equal(turn1B.forkMessageIndex, 0)
  assert.equal(turn1B.forkTurn, 0)
  assert.equal(turn1B.forkIsGreeting, true)

  const latestB = resolveReplayTarget(chatTurn0Greeting)
  assert.equal(latestB.turn, 2)
  assert.equal(latestB.userInput, '第二轮输入')
  assert.equal(latestB.forkMessageIndex, 2)
  assert.equal(latestB.assistantIndex, 5)

  assert.throws(() => resolveReplayTarget({ messages: [{ role: 'assistant', greeting: true, turn: 1, text: '只有开场白' }] }), /没有可重放/)
  assert.throws(() => resolveReplayTarget(chatTurn0Greeting, 9), /未找到可重放的第 9 轮/)
})

test('gameplay.inspect and gameplay.fork operate on live WebUI chats without test- session prefix', async () => {
  const sourceChat = {
    id: 'chat-webui-1',
    sessionId: 'webui-session-1',
    title: '夜雨客栈',
    mode: 'story',
    _storageRevision: 7,
    backgroundSessionId: 'bg-session-1',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '雨夜客栈灯火摇曳。' },
      { role: 'user', text: '上前搭话' },
      { role: 'assistant', turn: 2, text: '老板娘笑了笑。' },
    ],
  }
  const createdSessions = []
  const renamedHost = []
  const dispatched = []
  const host = {
    create: async req => { createdSessions.push(req) },
    rename: async req => { renamedHost.push(req) },
  }
  const api = createGameplayApi({
    controller: () => host,
    registry: { get: () => ({ phase: { kind: 'idle' } }) },
    llm: { resolveCallConfig: async v => v },
    store: { writeJson: async () => {}, readJson: async () => null },
    dispatch: async (method, args) => {
      dispatched.push({ method, args })
      if (method === 'getSessionActivity') return { activity: { busy: false } }
      if (method === 'getBackgroundRuns') {
        return {
          runs: [{ id: 'run-1', task: 'mvu', status: 'done', turn: 2, agentSessionId: 'bg-session-1' }],
          turns: [],
          activeJobs: [],
        }
      }
      if (method === 'prepareConversationFork') {
        return {
          turn: 1,
          atSeq: null,
          sourceRevision: 7,
          messageIndex: args.messageIndex,
          messageUid: 'uid-0',
          storyDirect: true,
        }
      }
      if (method === 'forkChat') {
        return {
          fork: { chatId: 'chat-fork-99', sessionId: args.targetSessionId, lastTurn: 1, messageCount: 1 },
        }
      }
      if (method === 'renameConversation') {
        return { title: args.title }
      }
      return {}
    },
    chatForSession: async id => (id === 'webui-session-1' ? sourceChat : null),
    readChat: async id => (id === 'chat-webui-1' ? sourceChat : null),
    listCards: async () => [],
    requests: async () => [{ id: 'req-1', scope: 'foreground', turn: 2 }],
    requestIndex: async () => [{ id: 'req-1', scope: 'foreground', turn: 2 }],
    native: async id => [
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'tool/call', data: { callId: 'c1', name: id === 'bg-session-1' ? 'tavern_apply_mvu' : 'worldbook_search', arguments: '{}' } },
      { type: 'turn/end', data: { turn: 2 } },
    ],
    dataRoot: 'test-data',
  })

  const inspected = await api.call('inspect', {
    chatId: 'chat-webui-1',
    includeNative: true,
    includeRequests: true,
    includeBackground: true,
  })
  assert.equal(inspected.chatId, 'chat-webui-1')
  assert.equal(inspected.sessionId, 'webui-session-1')
  assert.equal(inspected.running, false)
  assert.equal(inspected.events.length, 3)
  assert.equal(inspected.background.runs.length, 1)
  assert.equal(inspected.background.agents.length, 1)
  assert.equal(inspected.background.agents[0].nativeSessionId, 'bg-session-1')

  const forked = await api.call('fork', {
    chatId: 'chat-webui-1',
    messageIndex: 0,
    title: '[复现验证] 夜雨客栈 · 第2轮',
  })
  assert.equal(forked.chatId, 'chat-fork-99')
  assert.ok(forked.sessionId && !forked.sessionId.startsWith('test-'))
  assert.equal(forked.title, '[复现验证] 夜雨客栈 · 第2轮')
  assert.equal(createdSessions.length, 1)
  assert.equal(createdSessions[0].agentPreset, 'tavern')
  assert.equal(renamedHost.length, 1)
  assert.equal(renamedHost[0].title, '[复现验证] 夜雨客栈 · 第2轮')
  assert.ok(dispatched.some(d => d.method === 'prepareConversationFork' && d.args.messageIndex === 0))
  assert.ok(dispatched.some(d => d.method === 'forkChat' && d.args.targetSessionId === forked.sessionId))
  assert.ok(dispatched.some(d => d.method === 'renameConversation' && d.args.title === '[复现验证] 夜雨客栈 · 第2轮'))
})

test('runPlayCommand replay performs lossless fork, waits for fg+bg settlement, diffs MVU and preserves fork by default', async () => {
  const sourceChat = {
    id: 'chat-orig-42',
    sessionId: 'sess-orig-42',
    title: '白塔迷案',
    cardName: '白塔',
    cardPath: 'cards/tower.json',
    _storageRevision: 12,
    settleStatus: 'done',
    messages: [
      {
        role: 'assistant',
        greeting: true,
        turn: 1,
        text: '白塔钟声敲响。',
        variables: [{ stat_data: { gold: 100, hp: 10, flags: { metGuard: false } } }],
      },
      { role: 'user', text: '给守卫十枚金币打听密道' },
      {
        role: 'assistant',
        turn: 2,
        text: '修复前正文：守卫收下金币却什么也没记下来。',
        variables: [{ stat_data: { gold: 100, hp: 10, flags: { metGuard: false } } }],
      },
    ],
  }
  const sourceFgEvents = [
    { type: 'user/message', data: { content: '给守卫十枚金币打听密道' } },
    { type: 'tool/call', data: { callId: 'fg-1', name: 'worldbook_search', arguments: '{"q":"密道"}' } },
    { type: 'tool/result', data: { callId: 'fg-1', output: 'ok', isError: false } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '修复前正文：守卫收下金币却什么也没记下来。' }] } } },
    { type: 'turn/end', data: { turn: 2 } },
  ]
  const sourceBg = {
    runs: [{ id: 'r-old', task: 'mvu-settlement', status: 'error', turn: 2, agentSessionId: 'bg-old', error: 'initvar stripped' }],
    turns: [],
    activeJobs: [],
    agents: [
      {
        nativeSessionId: 'bg-old',
        events: [
          { type: 'tool/call', data: { callId: 'bg-c1', name: 'tavern_apply_mvu', arguments: '{}' } },
          { type: 'tool/result', data: { callId: 'bg-c1', output: 'failed', isError: true } },
          { type: 'turn/end', data: { turn: 1 } },
        ],
      },
    ],
  }

  let forkChat = null
  let forkFgEvents = []
  let forkBg = { runs: [], turns: [], activeJobs: [], agents: [] }
  let pollCount = 0
  let failReplay = false
  const rpcCalls = []

  const fakeClient = {
    rpc: async (method, payload) => {
      rpcCalls.push({ method, payload })
      if (method === 'gameplay.inspect') {
        if (payload.chatId === 'chat-orig-42' || payload.sessionId === 'sess-orig-42') {
          return {
            chatId: sourceChat.id,
            sessionId: sourceChat.sessionId,
            chat: sourceChat,
            activity: { busy: false },
            running: false,
            events: sourceFgEvents,
            requests: [],
            background: sourceBg,
          }
        }
        if (payload.sessionId === 'sess-fork-42') {
          pollCount += 1
          if (failReplay && pollCount >= 3) {
            forkChat = { ...forkChat, foregroundError: { turn: 2, message: 'HTTP 503' } }
            return { chat: forkChat, running: false, events: forkFgEvents }
          }
          // Poll 1: baseline before send
          // Poll 2: foreground running
          // Poll 3: foreground done, background settling
          // Poll 4+: foreground + background done
          if (pollCount === 2) {
            return {
              chatId: forkChat.id,
              sessionId: forkChat.sessionId,
              chat: forkChat,
              activity: { busy: false },
              running: true,
              events: forkFgEvents,
            }
          }
          if (pollCount === 3) {
            forkChat = {
              ...forkChat,
              settleStatus: 'running',
              messages: [
                ...forkChat.messages,
                { role: 'user', text: '给守卫十枚金币打听密道' },
                { role: 'assistant', turn: 2, text: '修复后正文：守卫掂了掂十枚金币，压低声音指了指西墙暗门。' },
              ],
            }
            forkFgEvents = [
              ...forkFgEvents,
              { type: 'user/message', data: { content: '给守卫十枚金币打听密道' } },
              { type: 'tool/call', data: { callId: 'fg-2', name: 'worldbook_search', arguments: '{"q":"密道"}' } },
              { type: 'tool/result', data: { callId: 'fg-2', output: 'ok', isError: false } },
              { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '修复后正文：守卫掂了掂十枚金币，压低声音指了指西墙暗门。' }] } } },
              { type: 'turn/end', data: { turn: 2 } },
            ]
            return {
              chatId: forkChat.id,
              sessionId: forkChat.sessionId,
              chat: forkChat,
              activity: { busy: true, phase: 'settlement' },
              running: false,
              events: forkFgEvents,
            }
          }
          if (pollCount >= 4) {
            forkChat = {
              ...forkChat,
              settleStatus: 'done',
              messages: forkChat.messages.map(m =>
                m.turn === 2 && m.role === 'assistant'
                  ? { ...m, variables: [{ stat_data: { gold: 90, hp: 10, flags: { metGuard: true } } }] }
                  : m
              ),
            }
            forkBg = {
              runs: [{ id: 'r-new', task: 'mvu-settlement', status: 'done', turn: 2, agentSessionId: 'bg-new' }],
              turns: [],
              activeJobs: [],
              agents: [
                {
                  nativeSessionId: 'bg-new',
                  events: [
                    { type: 'tool/call', data: { callId: 'bg-c2', name: 'tavern_apply_mvu', arguments: '{"gold":90}' } },
                    { type: 'tool/result', data: { callId: 'bg-c2', output: 'ok', isError: false } },
                    { type: 'turn/end', data: { turn: 1 } },
                  ],
                },
              ],
            }
          }
          return {
            chatId: forkChat.id,
            sessionId: forkChat.sessionId,
            chat: forkChat,
            activity: { busy: false },
            running: false,
            events: forkFgEvents,
            requests: [],
            background: forkBg,
          }
        }
      }
      if (method === 'gameplay.fork') {
        assert.equal(payload.chatId, 'chat-orig-42')
        assert.equal(payload.messageIndex, 0)
        assert.equal(payload.revision, 12)
        forkChat = {
          id: 'chat-fork-42',
          sessionId: 'sess-fork-42',
          title: payload.title,
          settleStatus: 'done',
          messages: [sourceChat.messages[0]],
        }
        forkFgEvents = [{ type: 'turn/end', data: { turn: 1 } }]
        return {
          chatId: 'chat-fork-42',
          sessionId: 'sess-fork-42',
          title: payload.title,
          fork: { chatId: 'chat-fork-42', sessionId: 'sess-fork-42', lastTurn: 1, messageCount: 1 },
        }
      }
      if (method === 'sendPlayerInput') {
        assert.equal(payload.sessionId, 'sess-fork-42')
        assert.equal(payload.text, '给守卫十枚金币打听密道')
        return { requestId: 'req-replay-1' }
      }
      if (method === 'getBackgroundRuns') {
        return { runs: forkBg.runs, activeJobs: [] }
      }
      if (method === 'getSession') {
        return { view: null }
      }
      if (method === 'deleteChat') {
        return { deleted: true }
      }
      throw new Error('Unexpected RPC: ' + method)
    },
  }

  let jsonOut = ''
  await runPlayCommand(['replay', 'chat-orig-42', '--poll-ms', '50', '--json'], {
    client: fakeClient,
    stdout: chunk => { jsonOut += String(chunk) },
  })
  const report = JSON.parse(jsonOut)

  assert.equal(report.source.chatId, 'chat-orig-42')
  assert.equal(report.replay.chatId, 'chat-fork-42')
  assert.equal(report.replay.title, '[复现验证] 白塔迷案 · 第2轮')
  assert.equal(report.target.turn, 2)
  assert.equal(report.target.forkMessageIndex, 0)
  assert.equal(report.target.userInput, '给守卫十枚金币打听密道')
  assert.equal(report.cleanedUp, false)
  assert.equal(report.before.backgroundTools[0].isError, true)
  assert.equal(report.after.backgroundTools[0].isError, false)
  assert.equal(report.comparison.mvuDiffCount, 2)
  assert.deepEqual(
    report.comparison.mvuDiff.map(d => ({ path: d.path, before: d.before, after: d.after, delta: d.delta })),
    [
      { path: '/stat_data/gold', before: 100, after: 90, delta: -10 },
      { path: '/stat_data/flags/metGuard', before: false, after: true, delta: undefined },
    ]
  )
  // Default keeps the forked chat (no deleteChat called)
  assert.equal(rpcCalls.some(c => c.method === 'deleteChat'), false)

  // Verify human-readable report formatting
  const textReport = formatReplayReportText(report)
  assert.match(textReport, /原局 chatId: chat-orig-42/)
  assert.match(textReport, /复现局 chatId: chat-fork-42/)
  assert.match(textReport, /\[复现验证\] 白塔迷案 · 第2轮/)
  assert.match(textReport, /已保留在 WebUI 左侧对话列表/)
  assert.match(textReport, /\/stat_data\/gold: 100 -> 90 \(Δ-10\)/)
  assert.match(textReport, /\/stat_data\/flags\/metGuard: false -> true/)

  // Now run again with --title and --cleanup
  pollCount = 0
  rpcCalls.length = 0
  let textOut = ''
  await runPlayCommand(['replay', 'chat-orig-42', '--turn', '2', '--title', '自定义验证局', '--cleanup', '--poll-ms', '50'], {
    client: fakeClient,
    stdout: chunk => { textOut += String(chunk) },
  })
  assert.match(textOut, /复现局标题: 自定义验证局/)
  assert.match(textOut, /已清理（--cleanup）/)
  assert.ok(rpcCalls.some(c => c.method === 'deleteChat' && c.payload.chatId === 'chat-fork-42'))

  failReplay = true
  pollCount = 0
  jsonOut = ''
  await runPlayCommand(['replay', 'chat-orig-42', '--poll-ms', '50', '--json'], {
    client: fakeClient,
    stdout: chunk => { jsonOut += String(chunk) },
  })
  const failed = JSON.parse(jsonOut).after
  assert.equal(failed.turn, 2)
  assert.equal(failed.body, '')
  assert.match(failed.foregroundError.message, /503/)
})

test('extractReplayTurnSnapshot + buildReplayComparison handles empty MVU cleanly', () => {
  const before = extractReplayTurnSnapshot({
    chat: { messages: [{ role: 'assistant', turn: 2, text: '旧正文' }] },
    targetTurn: 2,
    isFork: false,
  })
  const after = extractReplayTurnSnapshot({
    chat: { messages: [{ role: 'assistant', turn: 2, text: '新正文' }] },
    targetTurn: 2,
    isFork: true,
  })
  const report = buildReplayComparison({
    source: { chatId: 'c1', sessionId: 's1', title: '' },
    replay: { chatId: 'c2', sessionId: 's2', title: '[复现验证] c1 · 第2轮' },
    target: { turn: 2, roundIndex: 1, forkMessageIndex: 0, forkTurn: 1, forkIsGreeting: true, userInput: 'hi' },
    before,
    after,
  })
  assert.equal(report.comparison.hasMvu, false)
  assert.equal(report.comparison.mvuDiffCount, 0)
  assert.match(formatReplayReportText(report), /双方均无 MVU stat_data 快照/)
})

test('runPlayCommand replay waits through waiting-runtime and mvu.pending, and filters multi-turn background agent by agentTurn', async () => {
  const sourceChat = {
    id: 'chat-mvu-live',
    sessionId: 'sess-mvu-live',
    title: '同居女友-林微',
    _storageRevision: 73,
    settleStatus: 'done',
    mvu: { enabled: true, owner: 'official' },
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白', variables: [{ stat_data: { 当前时间: '11:30' } }] },
      { role: 'user', text: '第4轮输入' },
      { role: 'assistant', turn: 4, text: '第4轮正文', variables: [{ stat_data: { 当前时间: '11:40' } }] },
      { role: 'user', text: '第5轮一起做午饭' },
      {
        role: 'assistant',
        turn: 5,
        text: '修复前第5轮正文',
        variables: [{ stat_data: { 当前时间: '11:40', 好感度: 29 } }],
        mvu: { pending: false, modified: true, receipt: { status: 'updated', changes: [{ path: '/stat_data/好感度' }] } },
      },
    ],
  }
  const sourceBgAgentEvents = [
    { type: 'turn/start', data: { turn: 4 } },
    { type: 'tool/call', data: { callId: 't4', name: 'old_turn4_tool', arguments: '{}' } },
    { type: 'tool/result', data: { callId: 't4', output: 'ok', isError: false } },
    { type: 'turn/end', data: { turn: 4 } },
    { type: 'turn/start', data: { turn: 7 } },
    { type: 'tool/call', data: { callId: 't5', name: 'mvu_submit_update', arguments: '{"好感度":29}' } },
    { type: 'tool/result', data: { callId: 't5', output: 'ok', isError: false } },
    { type: 'turn/end', data: { turn: 7 } },
  ]
  const sourceRequests = [
    { scope: 'background', task: 'settlement', turn: 4, agentTurn: 4, status: 'completed', sessionId: 'bg-shared' },
    { scope: 'background', task: 'settlement', turn: 5, agentTurn: 7, status: 'completed', sessionId: 'bg-shared' },
  ]

  let forkChat = null
  let forkFgEvents = []
  let forkRequests = []
  let forkBgAgents = []
  let pollCount = 0

  const fakeClient = {
    rpc: async (method, payload) => {
      if (method === 'gameplay.inspect') {
        if (payload.chatId === 'chat-mvu-live' || payload.sessionId === 'sess-mvu-live') {
          return {
            chatId: sourceChat.id,
            sessionId: sourceChat.sessionId,
            chat: sourceChat,
            activity: { busy: false },
            running: false,
            events: [
              { type: 'user/message', data: { content: '第5轮一起做午饭' } },
              { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '修复前第5轮正文' }] } } },
              { type: 'turn/end', data: { turn: 5 } },
            ],
            requests: sourceRequests,
            background: {
              runs: [],
              turns: [],
              activeJobs: [],
              agents: [{ nativeSessionId: 'bg-shared', events: sourceBgAgentEvents }],
            },
          }
        }
        if (payload.sessionId === 'sess-mvu-fork') {
          pollCount += 1
          // Poll 1: baseline before send
          // Poll 2: fg done, settleStatus = 'waiting-runtime', activity.busy = false, activeJobs = []
          // Poll 3: settleStatus = 'done' but assistant.mvu.pending = true (still writing receipt)
          // Poll 4+: fully settled with mvu.receipt and updated 当前时间 = 12:15
          if (pollCount === 2) {
            forkChat = {
              ...forkChat,
              settleStatus: 'waiting-runtime',
              messages: [
                ...forkChat.messages,
                { role: 'user', text: '第5轮一起做午饭' },
                {
                  role: 'assistant',
                  turn: 5,
                  text: '修复后第5轮正文',
                  variables: [{ stat_data: { 当前时间: '11:40', 好感度: 29 } }],
                  mvu: { pending: true },
                },
              ],
            }
            forkFgEvents = [
              ...forkFgEvents,
              { type: 'user/message', data: { content: '第5轮一起做午饭' } },
              { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '修复后第5轮正文' }] } } },
              { type: 'turn/end', data: { turn: 5 } },
            ]
          } else if (pollCount === 3) {
            forkChat = {
              ...forkChat,
              settleStatus: 'done',
            }
          } else if (pollCount >= 4) {
            forkChat = {
              ...forkChat,
              settleStatus: 'done',
              messages: forkChat.messages.map(m =>
                m.turn === 5 && m.role === 'assistant'
                  ? {
                      ...m,
                      variables: [{ stat_data: { 当前时间: '12:15', 好感度: 31 } }],
                      mvu: {
                        pending: false,
                        modified: true,
                        receipt: {
                          status: 'updated',
                          changes: [
                            { path: '/stat_data/当前时间', before: '11:40', after: '12:15' },
                            { path: '/stat_data/好感度', before: '29', after: '31' },
                          ],
                        },
                      },
                    }
                  : m
              ),
            }
            forkRequests = [
              { scope: 'background', task: 'settlement', turn: 5, agentTurn: 2, status: 'completed', sessionId: 'bg-fork-1' },
            ]
            forkBgAgents = [
              {
                nativeSessionId: 'bg-fork-1',
                events: [
                  { type: 'turn/start', data: { turn: 2 } },
                  { type: 'tool/call', data: { callId: 'bf1', name: 'mvu_submit_update', arguments: '{"当前时间":"12:15"}' } },
                  { type: 'tool/result', data: { callId: 'bf1', output: 'ok', isError: false } },
                  { type: 'turn/end', data: { turn: 2 } },
                ],
              },
            ]
          }
          return {
            chatId: forkChat.id,
            sessionId: forkChat.sessionId,
            chat: forkChat,
            activity: { busy: false },
            running: false,
            events: forkFgEvents,
            requests: forkRequests,
            background: { runs: [], turns: [], activeJobs: [], agents: forkBgAgents },
          }
        }
      }
      if (method === 'gameplay.fork') {
        forkChat = {
          id: 'chat-mvu-fork',
          sessionId: 'sess-mvu-fork',
          title: payload.title,
          settleStatus: 'done',
          mvu: { enabled: true, owner: 'official' },
          messages: sourceChat.messages.slice(0, 3),
        }
        forkFgEvents = [{ type: 'turn/end', data: { turn: 4 } }]
        return {
          chatId: 'chat-mvu-fork',
          sessionId: 'sess-mvu-fork',
          title: payload.title,
          fork: { chatId: 'chat-mvu-fork', sessionId: 'sess-mvu-fork', lastTurn: 4, messageCount: 3 },
        }
      }
      if (method === 'sendPlayerInput') return { requestId: 'req-mvu-1' }
      if (method === 'getBackgroundRuns') return { runs: [], activeJobs: [] }
      if (method === 'getSession') return { view: null }
      throw new Error('Unexpected RPC: ' + method)
    },
  }

  let jsonOut = ''
  await runPlayCommand(['replay', 'chat-mvu-live', '--turn', '5', '--poll-ms', '50', '--json'], {
    client: fakeClient,
    stdout: chunk => { jsonOut += String(chunk) },
  })
  const report = JSON.parse(jsonOut)

  // Must have waited past poll 2 (waiting-runtime) and poll 3 (mvu.pending=true) to poll 4+
  assert.ok(pollCount >= 4)
  // Source turn 5 background tools filtered to agentTurn 7 only (no old_turn4_tool!)
  assert.deepEqual(report.before.backgroundTools.map(t => t.name), ['mvu_submit_update'])
  assert.deepEqual(report.before.backgroundRuns.map(r => r.task), ['settlement'])
  // Replayed fork turn 5 settled with MVU receipt (🎚 2) and updated 当前时间
  assert.equal(report.after.mvuEnabled, true)
  assert.equal(report.after.mvuChangeCount, 2)
  assert.deepEqual(report.after.backgroundTools.map(t => t.name), ['mvu_submit_update'])
  assert.deepEqual(report.after.backgroundRuns.map(r => r.task), ['settlement'])
  assert.deepEqual(
    report.comparison.mvuDiff.map(d => ({ path: d.path, before: d.before, after: d.after })),
    [
      { path: '/stat_data/当前时间', before: '11:40', after: '12:15' },
      { path: '/stat_data/好感度', before: 29, after: 31 },
    ]
  )
  const textReport = formatReplayReportText(report)
  assert.match(textReport, /修复后 MVU 回执: 🎚 2 项变更/)
  assert.match(textReport, /\/stat_data\/当前时间: "11:40" -> "12:15"/)
})
