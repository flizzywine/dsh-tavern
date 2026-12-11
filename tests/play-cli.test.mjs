import test from 'node:test'
import assert from 'node:assert/strict'
import { createGameplayApi } from '../tavern-plugin/lib/gameplay-api.js'
import {
  parsePlayCliArgs,
  splitProviderModel,
  createPlayClient,
  summarizeNativeTrace,
  extractStoryMessages,
  runPlayCommand,
} from '../bin/play-cli.mjs'

test('gameplay API supports skipBrowserScripts (MVU skip), config, regen, and background native trace', async () => {
  const model = { provider: 'openai', model: 'gpt-test', reasoningEffort: 'medium' }
  const bgModel = { provider: 'openai', model: 'gpt-mini', reasoningEffort: 'low' }
  const owners = new Map()
  let selected = null
  let mvuDisabled = false
  const dispatched = []
  const prompted = []
  const agent = { phase: { kind: 'idle' } }
  const chat = {
    id: 'chat-1',
    mode: 'story',
    cardPath: 'cards/mvu.json',
    cardName: 'MVU 卡',
    playerName: '玩家',
    mvu: { enabled: true, owner: 'official', openingInitialization: { status: 'pending' } },
    messages: [{ role: 'assistant', turn: 0, text: '开场白' }],
  }
  const host = {
    create: async () => {},
    prompt: async req => { prompted.push(req) },
    cancel: async () => {},
    agents: { selectForNextRequest(target, value) { assert.equal(target, agent); selected = value } },
  }
  const api = createGameplayApi({
    controller: () => host,
    registry: { get: () => agent },
    llm: { resolveCallConfig: async value => value },
    store: {
      writeJson: async (key, value) => { owners.set(key, structuredClone(value)) },
      readJson: async key => owners.get(key) || null,
    },
    dispatch: async (method, args) => {
      dispatched.push({ method, args })
      if (method === 'getSessionActivity') return { activity: { busy: false } }
      if (method === 'getConversationBackgroundModel') return { backgroundModel: bgModel }
      if (method === 'regenBody') return { sessionRunning: true }
      if (method === 'getBackgroundRuns') return { runs: [{ id: 'r1', agentSessionId: 'background-agent-1', task: 'settlement', status: 'done' }] }
      return {}
    },
    chatForSession: async () => chat,
    listCards: async () => [{ path: 'cards/mvu.json', name: 'MVU 卡' }],
    requiresBrowser: async c => Boolean(c.mvu?.enabled),
    disableMvu: async c => {
      mvuDisabled = true
      c.mvu = { ...c.mvu, enabled: false, openingInitialization: { status: 'skipped' } }
      return c
    },
    requestIndex: async () => [],
    native: async id => [{ type: 'turn/end', data: { sessionId: id } }],
    dataRoot: 'test-data',
  })

  const created = await api.call('create', {
    sourceCard: 'mvu.json',
    model,
    backgroundModel: bgModel,
    openingId: 'alt-1',
    preset: 'presets/main.json',
    skipBrowserScripts: true,
  })
  assert.equal(mvuDisabled, true)
  assert.equal(created.mvuSkipped, true)
  assert.equal(created.requiresBrowser, false)
  assert.deepEqual(selected, model)
  assert.ok(dispatched.some(d => d.method === 'startChat' && d.args.openingId === 'alt-1'))
  assert.ok(dispatched.some(d => d.method === 'applyConversationPreset' && d.args.path === 'presets/main.json'))
  assert.ok(dispatched.some(d => d.method === 'setConversationBackgroundModel' && d.args.backgroundModel.model === 'gpt-mini'))

  // Send works on the MVU card without throwing
  const sent = await api.call('send', { sessionId: created.sessionId, input: '向前探索' })
  assert.equal(sent.accepted, true)
  assert.equal(prompted.length, 1)

  // Config updates foreground model & reasoningEffort
  const nextModel = { provider: 'anthropic', model: 'claude-test', reasoningEffort: 'high' }
  const cfg = await api.call('config', { sessionId: created.sessionId, model: nextModel, preset: '' })
  assert.deepEqual(cfg.model, nextModel)
  assert.deepEqual(selected, nextModel)
  assert.ok(dispatched.some(d => d.method === 'applyConversationPreset' && d.args.path === ''))

  // Regen re-applies isolated model and forwards guidance + fresh
  const reg = await api.call('regen', { sessionId: created.sessionId, guidance: '更有悬念', fresh: true })
  assert.equal(reg.accepted, true)
  assert.ok(dispatched.some(d => d.method === 'regenBody' && d.args.guidance === '更有悬念' && d.args.fresh === true))

  // Background agent native trace is readable via getBackgroundRuns authorization
  const bgNative = await api.call('native', { sessionId: created.sessionId, nativeSessionId: 'background-agent-1' })
  assert.equal(bgNative.events.length, 1)
})

test('parsePlayCliArgs and splitProviderModel parse flags cleanly', () => {
  const opts = parsePlayCliArgs([
    'new',
    '--card', 'hero.png',
    '--model', 'deepseek/deepseek-reasoner',
    '--reasoning', 'high',
    '--bg-model', 'openai/gpt-4o-mini',
    '--bg-reasoning', 'low',
    '--opening', 'alt-2',
    '--preset', 'none',
    '--json',
  ])
  assert.equal(opts.subcommand, 'new')
  assert.equal(opts.card, 'hero.png')
  assert.deepEqual(splitProviderModel(opts.provider, opts.model), { provider: 'deepseek', model: 'deepseek-reasoner' })
  assert.equal(opts.reasoning, 'high')
  assert.deepEqual(splitProviderModel(opts.bgProvider, opts.bgModel), { provider: 'openai', model: 'gpt-4o-mini' })
  assert.equal(opts.bgReasoning, 'low')
  assert.equal(opts.opening, 'alt-2')
  assert.equal(opts.preset, 'none')
  assert.equal(opts.json, true)

  const sendOpts = parsePlayCliArgs(['send', 'test-123', '你好', '世界', '--wait-bg', '--timeout', '90'])
  assert.equal(sendOpts.subcommand, 'send')
  assert.deepEqual(sendOpts.positionals, ['test-123', '你好', '世界'])
  assert.equal(sendOpts.wait, true)
  assert.equal(sendOpts.waitBg, true)
  assert.equal(sendOpts.timeoutSec, 90)
})

test('createPlayClient exchanges ?token for auth cookie and sends Origin + Cookie on RPC', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, init })
    if (init.method === 'GET') {
      return {
        status: 303,
        ok: false,
        headers: { getSetCookie: () => ['dsh-auth=secret123; HttpOnly; Path=/'] },
        body: { cancel: async () => {} },
      }
    }
    return {
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ ok: true, cards: [{ path: 'cards/a.png', name: 'A' }] }),
    }
  }
  const client = createPlayClient({ url: 'http://127.0.0.1:3081/?token=tok-xyz', fetchImpl: fakeFetch })
  const [res1, res2] = await Promise.all([
    client.rpc('gameplay.cards', {}),
    client.rpc('gameplay.cards', {}),
  ])
  assert.equal(res1.cards.length, 1)
  assert.equal(res2.cards.length, 1)
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url, 'http://127.0.0.1:3081/?token=tok-xyz')
  assert.equal(calls[1].url, 'http://127.0.0.1:3081/api/dsh-tavern/gameplay.cards')
  assert.equal(calls[1].init.headers.Cookie, 'dsh-auth=secret123')
  assert.equal(calls[2].init.headers.Cookie, 'dsh-auth=secret123')
  assert.equal(calls[1].init.headers.Origin, 'http://127.0.0.1:3081')
})

test('summarizeNativeTrace structures reasoning, tool calls/results, and outputs per turn', () => {
  const trace = summarizeNativeTrace([
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'system/message', data: { turn: 1, message: { content: 'sys' } } },
    { type: 'turn/end', data: { turn: 1, reason: 'stop' } },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '推开门' }] } },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '<system-reminder>cwd</system-reminder>' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'thinking', thinking: '检查门后世界书' }] } } },
    { type: 'tool/call', data: { callId: 'call_001', name: 'tavern_recall_history', arguments: '{"query":"门"}' } },
    { type: 'tool/result', data: { message: { role: 'tool', toolCallId: 'call_001', content: [{ type: 'text', text: '门后是走廊' }] } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '你推开了沉重的木门。' }] }, usage: { input: 10, output: 20 } } },
    { type: 'turn/end', data: { turn: 2, reason: 'stop' } },
  ])
  assert.equal(trace.turnCount, 1)
  assert.equal(trace.turns[0].userInput, '推开门')
  assert.deepEqual(trace.turns[0].reasoning, ['检查门后世界书'])
  assert.equal(trace.turns[0].toolCalls.length, 1)
  assert.deepEqual(trace.turns[0].toolCalls[0].arguments, { query: '门' })
  assert.equal(trace.turns[0].toolCalls[0].result, '门后是走廊')
  assert.deepEqual(trace.turns[0].outputs, ['你推开了沉重的木门。'])
  assert.equal(trace.turns[0].completed, true)
  assert.deepEqual(trace.turns[0].usage, { input: 10, output: 20 })
})

test('runPlayCommand drives new -> send -> regen -> body -> trace in JSON mode', async () => {
  let turnCounter = 0
  let fgEvents = []
  let messages = [{ role: 'assistant', turn: 0, messageUid: 'm0', text: '欢迎来到酒馆。' }]
  const fakeClient = {
    rpc: async (method, payload) => {
      if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.png', name: '旅店' }] }
      if (method === 'gameplay.create') {
        return {
          sessionId: 'test-00000000-0000-0000-0000-000000000001',
          chat: { id: 'chat-inn', cardPath: 'cards/inn.png', cardName: '旅店', mode: 'story', messages },
          model: payload.model,
          requiresBrowser: false,
          mvuSkipped: false,
        }
      }
      if (method === 'gameplay.send') {
        turnCounter += 1
        // Simulate DSHT creating an empty streaming placeholder before turn/end arrives
        messages = [...messages, { role: 'user', turn: turnCounter, text: payload.input }, { role: 'assistant', turn: turnCounter, messageUid: `m${turnCounter}`, text: '' }]
        let polls = 0
        const origState = fakeClient.rpc
        setTimeout(() => {
          messages = messages.map(m => m.turn === turnCounter && m.role === 'assistant' ? { ...m, text: `回复：${payload.input}` } : m)
          fgEvents = [...fgEvents, { type: 'user/message', data: { content: payload.input } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: `回复：${payload.input}` }] } } }, { type: 'turn/end', data: {} }]
        }, 120)
        void polls; void origState
        return { accepted: true, input: payload.input }
      }
      if (method === 'gameplay.regen') {
        messages = messages.map(m => m.turn === turnCounter && m.role === 'assistant' ? { ...m, swipeId: 1, text: '重生成后的正文' } : m)
        fgEvents = [...fgEvents, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '重生成后的正文' }] } } }, { type: 'turn/end', data: {} }]
        return { accepted: true }
      }
      if (method === 'gameplay.state') {
        const lastAssistant = messages.findLast(m => m.role === 'assistant')
        const running = Boolean(lastAssistant && lastAssistant.text === '')
        return { chat: { id: 'chat-inn', messages, settleStatus: 'idle', regenInProgress: false }, activity: { busy: false }, running }
      }
      if (method === 'getSession') return { view: { replyProjections: messages.filter(m => m.role === 'assistant').map(m => ({ turn: m.turn, text: m.text })) } }
      if (method === 'gameplay.native') return { events: payload.nativeSessionId ? [{ type: 'turn/end', data: {} }] : fgEvents }
      if (method === 'gameplay.requests') return { requests: [{ id: 'req-1', scope: 'foreground', turn: 1, request: { provider: 'p', model: 'm' } }] }
      if (method === 'getBackgroundRuns') return { runs: [{ id: 'bg-1', task: 'settlement', status: 'done', agentSessionId: 'bg-agent-1' }], turns: [] }
      if (method === 'getWorldBookRecallLog') return { entries: [] }
      throw new Error('Unexpected RPC: ' + method)
    },
  }

  async function captureJson(args) {
    let out = ''
    await runPlayCommand(args, { client: fakeClient, stdout: chunk => { out += String(chunk) } })
    return JSON.parse(out)
  }

  const created = await captureJson(['new', '--card', '旅店', '--model', 'p/m', '--json'])
  assert.equal(created.sessionId, 'test-00000000-0000-0000-0000-000000000001')
  assert.equal(created.opening, '欢迎来到酒馆。')

  const sent = await captureJson(['send', created.sessionId, '点一杯麦酒', '--poll-ms', '50', '--json'])
  assert.equal(sent.body, '回复：点一杯麦酒')

  const reg = await captureJson(['regen', created.sessionId, '--guidance', '更生动', '--poll-ms', '50', '--json'])
  assert.equal(reg.body, '重生成后的正文')

  const body = await captureJson(['body', created.sessionId, '--json'])
  assert.equal(body.text, '重生成后的正文')

  const trace = await captureJson(['trace', created.sessionId, '--scope', 'all', '--json'])
  assert.equal(trace.foreground.trace.turnCount, 2)
  assert.equal(trace.background.runs.length, 1)
  assert.equal(trace.background.agents.length, 1)
})

test('extractStoryMessages prefers projected display text and preserves rawText', () => {
  const list = extractStoryMessages(
    { messages: [{ role: 'assistant', turn: 1, text: 'raw <tag>', sourceText: 'raw <tag>' }] },
    { replyProjections: [{ turn: 1, text: 'clean text' }] },
  )
  assert.equal(list.length, 1)
  assert.equal(list[0].text, 'clean text')
  assert.equal(list[0].rawText, 'raw <tag>')
})
