import test from 'node:test'
import assert from 'node:assert/strict'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'

// A stream cut off at the output limit leaves a submit_story call without its receipt:
// storySubmissionForTurn() finds nothing, and the visible text blocks are empty because
// the body sits in the tool arguments. That is a truncated turn, not a model that wrote
// nothing, and the failure record has to say so.
function harness(events) {
  const handlers = new Map()
  const failures = []
  const finalized = []
  const session = { id: 'session', events }
  registerTurnLifecycleHooks({
    ctx: { on: (name, fn) => handlers.set(name, fn) },
    autoChoices: { cancel() {}, completed: async () => {} },
    pluginBodyGeneration: { validateResult: async () => {} },
    reconcileWhenIdle() {},
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => undefined,
    clearRuntimePresetRequestState() {},
    contentText: () => '继续',
    ensureNativeSystemPrefix: async () => {},
    foregroundStrategies: {},
    nativeWorldBookTemplateContext: async () => ({}),
    publishResourceWorkspace: async () => null,
    readChatCard: async () => undefined,
    requestPerformance: { run: async (_method, _id, operation) => operation() },
    userMessageForTurn: () => ({ role: 'user', content: [{ type: 'text', text: '继续' }] }),
    requestIdForTurn: () => 'req',
    runtimePrompt: () => '',
    sessionStore: { flush() {} },
    turnOrchestrator: { recordFailure: async value => failures.push(value), modeFor: async () => 'story' },
    foregroundHandoff: { finalize: async value => { finalized.push(value); return {} }, end() {} },
    replaceAssistantReply() {},
  })
  return {
    failures,
    finalized,
    stop: () => handlers.get('agent/turn-stopping')({ agent: { session }, turn: 2 })
  }
}

function attemptThatStreamedSubmission() {
  return {
    turn: 2,
    step: 1,
    stream: [
      { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'tool-call' } },
      { type: 'tool-call-chunks', index: 0, id: 'c1', name: 'submit_story', args: [
        '{"content":"门扇无声滑开的刹那，璀璨夺目的暖黄水晶灯光',
        '倾泻而出，瞬间将我们母子二人笼罩在一片奢靡温热的空气里。'
      ] },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'Provider stopped with: SAFETY', code: 'PI_AI_ERROR' } } } }
    ]
  }
}

test('a provider that stops mid-stream still keeps the body it already streamed', async () => {
  // SAFETY / idle timeout: no assistant/message exists, only the attempt's stream.
  const h = harness([
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'assistant/attempt', data: attemptThatStreamedSubmission() }
  ])
  await h.stop()
  assert.equal(h.failures.length, 0, '抢救到的正文不该记成空回合')
  assert.equal(h.finalized.length, 1)
  assert.equal(h.finalized[0].assistantText, '门扇无声滑开的刹那，璀璨夺目的暖黄水晶灯光倾泻而出，瞬间将我们母子二人笼罩在一片奢靡温热的空气里。')
  assert.equal(h.finalized[0].incomplete, true)
})

test('attempt 流中未闭合的 text-chunks 正文也能被完整抢救且不混入思考过程', async () => {
  const h = harness([
    { type: 'turn/start', data: { turn: 2 } },
    {
      type: 'assistant/attempt',
      data: {
        turn: 2,
        step: 1,
        stream: [
          { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
          { type: 'reasoning-chunks', index: 0, texts: ['这是一段很长的思考过程'] },
          { type: 'chunk', chunk: { type: 'block-start', index: 1, blockType: 'text' } },
          { type: 'text-chunks', index: 1, texts: ['第一段正文，', '第二段正文。'] },
          { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'Provider finish_reason: content_filter', code: 'PI_AI_ERROR' } } } }
        ]
      }
    }
  ])
  await h.stop()
  assert.equal(h.failures.length, 0)
  assert.equal(h.finalized.length, 1)
  assert.equal(h.finalized[0].assistantText, '第一段正文，第二段正文。')
  assert.equal(h.finalized[0].incomplete, true)
})

test('未提交正文或空回的 turn/end 不触发自动候选项', async () => {
  const handlers = new Map()
  const autoChoiceCalls = []
  const session = {
    id: 'session',
    events: [
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'assistant/message', seq: 1, data: { turn: 2, message: { id: 'm-2', source: { kind: 'model' }, content: [] } } }
    ]
  }
  registerTurnLifecycleHooks({
    ctx: { on: (name, fn) => handlers.set(name, fn) },
    autoChoices: { cancel() {}, completed: async value => autoChoiceCalls.push(value) },
    pluginBodyGeneration: { validateResult: async () => {} },
    reconcileWhenIdle() {},
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => undefined,
    clearRuntimePresetRequestState() {},
    contentText: () => '',
    ensureNativeSystemPrefix: async () => {},
    foregroundStrategies: {},
    nativeWorldBookTemplateContext: async () => ({}),
    publishResourceWorkspace: async () => null,
    readChatCard: async () => undefined,
    requestPerformance: { run: async (_method, _id, operation) => operation() },
    userMessageForTurn: () => ({ role: 'user', content: [] }),
    requestIdForTurn: () => 'req',
    runtimePrompt: () => '',
    sessionStore: { flush() {} },
    turnOrchestrator: { recordFailure: async () => {}, modeFor: async () => 'story' },
    foregroundHandoff: { finalize: async () => ({ saved: true }), end: () => false },
    replaceAssistantReply() {},
  })
  handlers.get('session/event')(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  assert.equal(autoChoiceCalls.length, 0)
})

test('agent/turn-stopping：前台工具结果或世界书读取提取抛错时降级为空数组并告警，不阻断正文落盘', async t => {
  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))
  t.after(() => { console.warn = origWarn })

  const runWith = ({ toolNetworkFor, extractWorldbookReadEntries }) => {
    const handlers = new Map()
    const finalized = []
    const session = {
      id: 'session-isolate',
      events: [
        { type: 'turn/start', data: { turn: 2 } },
        { type: 'tool/call', seq: 1, data: { turn: 2, callId: 'c1', name: 'custom_net', arguments: '{"query":"test"}' } },
        {
          type: 'tool/result',
          seq: 2,
          data: {
            turn: 2,
            message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '检索结果' }] }
          }
        },
        {
          type: 'assistant/message',
          seq: 3,
          data: { turn: 2, message: { id: 'm-2', source: { kind: 'model' }, content: [{ type: 'text', text: '本轮正文已完整生成。' }] } }
        }
      ]
    }
    registerTurnLifecycleHooks({
      ctx: { on: (name, fn) => handlers.set(name, fn) },
      autoChoices: { cancel() {}, completed: async () => {} },
      pluginBodyGeneration: { validateResult: async () => {} },
      reconcileWhenIdle() {},
      backgroundAgentRunner: { owns: () => false },
      hookChatForSession: async () => undefined,
      clearRuntimePresetRequestState() {},
      contentText: () => '继续',
      ensureNativeSystemPrefix: async () => {},
      foregroundStrategies: {},
      nativeWorldBookTemplateContext: async () => ({}),
      publishResourceWorkspace: async () => null,
      readChatCard: async () => undefined,
      requestPerformance: { run: async (_method, _id, operation) => operation() },
      userMessageForTurn: () => ({ role: 'user', content: [{ type: 'text', text: '继续' }] }),
      requestIdForTurn: () => 'req',
      runtimePrompt: () => '',
      sessionStore: { flush() {} },
      turnOrchestrator: { recordFailure: async () => {}, modeFor: async () => 'story' },
      foregroundHandoff: { finalize: async value => { finalized.push(value); return {} }, end() {} },
      replaceAssistantReply() {},
      toolNetworkFor,
      extractWorldbookReadEntries,
    })
    return handlers.get('agent/turn-stopping')({ agent: { session }, turn: 2 }).then(() => finalized)
  }

  // 1. 工具结果提取抛错，世界书读取记录仍保留，正文正常落盘
  const wbSample = [{ ref: '钟楼', text: '【世界书 · 钟楼】\n内容', source: 'lookup' }]
  const f1 = await runWith({
    toolNetworkFor: () => { throw new Error('capability lookup boom') },
    extractWorldbookReadEntries: () => wbSample
  })
  assert.equal(f1.length, 1)
  assert.equal(f1[0].assistantText, '本轮正文已完整生成。')
  assert.deepEqual(f1[0].foregroundToolResults, [])
  assert.deepEqual(f1[0].worldbookReadEntries, wbSample)

  // 2. 世界书读取提取抛错，工具结果仍保留，正文正常落盘
  const f2 = await runWith({
    toolNetworkFor: name => (name === 'custom_net' ? 'search' : undefined),
    extractWorldbookReadEntries: () => { throw new Error('worldbook lookup boom') }
  })
  assert.equal(f2.length, 1)
  assert.equal(f2[0].assistantText, '本轮正文已完整生成。')
  assert.equal(f2[0].foregroundToolResults.length, 1)
  assert.equal(f2[0].foregroundToolResults[0].tool, 'custom_net')
  assert.deepEqual(f2[0].worldbookReadEntries, [])

  assert.ok(warnings.some(line => line.includes('capability lookup boom')), '应记录工具提取失败 warning')
  assert.ok(warnings.some(line => line.includes('worldbook lookup boom')), '应记录世界书提取失败 warning')
})
