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
