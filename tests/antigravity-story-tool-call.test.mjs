import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { STORY_CONTEXT_TOOL_NAME, STORY_SUBMIT_TOOL_NAME, createStoryContextTool } from '../tavern-plugin/lib/domain/story-tool-submission.js'
import { createAntigravityAdapterState, projectAntigravityRequest, readAntigravityStoryContext } from '../tavern-plugin/lib/domain/antigravity-request-adapter.js'
import { READ_ATTACHMENT_TOOL } from '../tavern-plugin/lib/domain/foreground-tools.js'

function createStrategyHarness({
  provider = 'antigravity',
  model = 'gemini-4-hydrogen',
  storyOutputToolCall = true,
  storyToolThinking = false,
  extraTools = []
} = {}) {
  const stagedRequests = new Map()
  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      stagedRequests,
      storyOutputToolCall: async () => storyOutputToolCall,
      historyToolCall: async () => false,
      storyToolThinking: async () => storyToolThinking,
      modeFor: async () => 'story',
      visibleTools: async () => [STORY_SUBMIT_TOOL_NAME, 'worldbook_search', ...extraTools.map(t => t.name)],
      callableTools: async () => [STORY_SUBMIT_TOOL_NAME, 'worldbook_search', ...extraTools.map(t => t.name)],
      resolvePreset: async () => null,
      prepareTurn: async () => ({
        ready: true,
        mode: 'story',
        frame: {
          frameId: 'f1',
          operationId: 'op1',
          branchId: 'b1',
          basedOnRevision: 1,
          source: {},
          userInput: { projectedText: '推开酒馆的门' }
        }
      }),
      appendFrame: () => ({ appended: true }),
      recordFrame: () => {}
    }
  })

  stagedRequests.set('sess-agy', {
    mode: 'story',
    storyOutputToolCall,
    storyToolThinking,
    historyToolCall: false,
    callableToolNames: [STORY_SUBMIT_TOOL_NAME, 'worldbook_search', ...extraTools.map(t => t.name)],
    frame: { frameId: 'f1', userInput: { projectedText: '推开酒馆的门' } }
  })

  const rawRequest = {
    sessionId: 'sess-agy',
    provider,
    model,
    system: '角色设定',
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开酒馆的门' }] }],
    tools: [
      {
        name: STORY_SUBMIT_TOOL_NAME,
        description: '提交正文',
        parameters: {
          type: 'object',
          properties: {
            analysis: { type: 'string' },
            think: { type: 'string' },
            content: { type: 'string' }
          },
          required: ['content']
        }
      },
      { name: 'worldbook_search', description: '查世界书', parameters: { type: 'object', properties: {} } },
      ...extraTools
    ]
  }
  return strategies.projectRequest(rawRequest)
}

test('antigravity storyOutputToolCall attaches hostHandoffTools and trims submit_story schema', () => {
  const noThink = createStrategyHarness({ provider: 'antigravity', storyToolThinking: false })
  assert.deepEqual(noThink.hostHandoffTools, [STORY_SUBMIT_TOOL_NAME])
  assert.equal(noThink.toolChoice, 'any')
  const submitNoThink = noThink.tools.find(t => t.name === STORY_SUBMIT_TOOL_NAME)
  assert.deepEqual(Object.keys(submitNoThink.parameters.properties), ['content'])
  assert.deepEqual(submitNoThink.parameters.required, ['content'])

  const withThink = createStrategyHarness({ provider: 'antigravity', storyToolThinking: true })
  const submitWithThink = withThink.tools.find(t => t.name === STORY_SUBMIT_TOOL_NAME)
  assert.deepEqual(Object.keys(submitWithThink.parameters.properties), ['analysis', 'content'])
  assert.deepEqual(submitWithThink.parameters.required, ['analysis', 'content'])

  // HTTP providers keep hostHandoffTools metadata without prematurely mutating options.tools.
  const openaiReq = createStrategyHarness({ provider: 'openai', model: 'gpt-5', storyToolThinking: false })
  assert.deepEqual(openaiReq.hostHandoffTools, [STORY_SUBMIT_TOOL_NAME])
  const submitOpenai = openaiReq.tools.find(t => t.name === STORY_SUBMIT_TOOL_NAME)
  assert.deepEqual(Object.keys(submitOpenai.parameters.properties), ['analysis', 'think', 'content'])
})

test('有附件会话包含 tavern_read_attachment 时写入 hostStepTools 而非 hostHandoffTools', () => {
  const attachmentTool = { name: READ_ATTACHMENT_TOOL, description: '读取本会话附件', parameters: { type: 'object', properties: {} } }

  const withSubmit = createStrategyHarness({ provider: 'antigravity', storyOutputToolCall: true, extraTools: [attachmentTool] })
  assert.deepEqual(withSubmit.hostHandoffTools, [STORY_SUBMIT_TOOL_NAME])
  assert.deepEqual(withSubmit.hostStepTools, [READ_ATTACHMENT_TOOL])
  assert.equal(withSubmit.agyFileAttachmentTool, READ_ATTACHMENT_TOOL)

  const withoutSubmit = createStrategyHarness({ provider: 'antigravity', storyOutputToolCall: false, extraTools: [attachmentTool] })
  assert.equal(withoutSubmit.hostHandoffTools, undefined)
  assert.deepEqual(withoutSubmit.hostStepTools, [READ_ATTACHMENT_TOOL])
  assert.equal(withoutSubmit.agyFileAttachmentTool, READ_ATTACHMENT_TOOL)
  assert.equal(withoutSubmit.toolChoice, undefined)

  const nonAgy = createStrategyHarness({ provider: 'openai', model: 'gpt-5', storyOutputToolCall: true, extraTools: [attachmentTool] })
  assert.equal(nonAgy.agyFileAttachmentTool, undefined)
})

test('model-stream captures submit_story body from block-end when no tool-call-delta arrived, without double-appending when delta did arrive', async t => {
  // The default is now chunked; exercise the explicit inline handoff independently of local settings.
  const previousMode = process.env.DSH_AGY_OVERFLOW_CONTEXT_MODE
  t.after(() => {
    if (previousMode === undefined) delete process.env.DSH_AGY_OVERFLOW_CONTEXT_MODE
    else process.env.DSH_AGY_OVERFLOW_CONTEXT_MODE = previousMode
  })
  process.env.DSH_AGY_OVERFLOW_CONTEXT_MODE = 'inline'
  async function runStream(chunks) {
    let streamHandler
    const appended = []
    const sent = []
    let finishState = null
    const chunkStream = () => (async function* () {
      for (const c of chunks) yield c
    })()
    const ctx = {
      on(event, handler) {
        if (event === 'llm/stream') streamHandler = handler
      },
      get: () => undefined,
      logger: () => ({ warn() {} }),
      // The hook re-dispatches a projected request through ctx.llm.stream; capture it so the
      // assertions see exactly what would reach dsh-agy-link.
      llm: { stream(options) { sent.push({ raw: options, snapshot: structuredClone(options) }); return chunkStream() } }
    }
    const chat = { id: 'chat-1', mode: 'story', requestMode: 'sillytavern' }
    registerModelStreamHooks({
      ctx,
      agentRegistry: new Map(),
      sessionStore: { get: () => undefined, flush: async () => {} },
      backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
      chatForSession: async () => undefined,
      chatHeaderForSession: async () => chat,
      str: v => (typeof v === 'string' ? v : (v == null ? '' : String(v))),
      foregroundStrategies: {
        projectRequest: () => null,
        completeRequest: () => true
      },
      fullTemplateRuntime: {},
      modelRequestLog: { record: async () => ({ id: 'req-1' }), complete: async () => {} },
      worldbookRecallLog: { requested: async () => {}, completed: async () => {} },
      requestCoordinates: new Map([['sess-agy', { turn: 1, step: 1 }]]),
      sessionStateForSession: async () => null,
      updateChat: async () => {},
      runtimePrompt: () => '',
      storyRetention: async () => ({}),
      openReplyObservers: () => ({
        append(text) { appended.push(text) },
        finish(completed, cleanStop) { finishState = { completed, cleanStop } }
      })
    })

    const req = createStrategyHarness({ provider: 'antigravity' })
    const yielded = []
    for await (const chunk of streamHandler(req, chunkStream)) {
      yielded.push(chunk)
    }
    return { appended, finishState, yielded, sent }
  }

  // Case 1: block-end only (no tool-call-delta).
  const blockEndOnly = await runStream([
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'tc-1', name: STORY_SUBMIT_TOOL_NAME, arguments: JSON.stringify({ content: '无增量正文。' }) } },
    { type: 'finish', reason: { kind: 'tool-calls' } }
  ])
  assert.deepEqual(blockEndOnly.appended, ['无增量正文。'])
  assert.deepEqual(blockEndOnly.finishState, { completed: true, cleanStop: false })
  // The story turn reaches dsh-agy-link with the DSH session id untouched and the tavern
  // scoping switches attached; the handoff tool metadata survives projection.
  const forwarded = blockEndOnly.sent[0].snapshot
  assert.equal(forwarded.sessionId, 'sess-agy')
  assert.equal(forwarded.agySessionLineage, undefined)
  assert.equal(forwarded.agyOverflowContextMode, 'inline')
  assert.equal(forwarded.agyInlineContextOnly, true)
  assert.equal(forwarded.agyDisableCompactionDetection, true)
  assert.deepEqual(forwarded.hostHandoffTools, [STORY_SUBMIT_TOOL_NAME])
  assert.deepEqual(forwarded.tools.map(t => t.name), [STORY_SUBMIT_TOOL_NAME, 'worldbook_search'])

  // Case 2: tool-call-delta followed by block-end (host-handoff shape) must not duplicate.
  process.env.DSH_AGY_OVERFLOW_CONTEXT_MODE = 'auto'
  const withDelta = await runStream([
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: 'tc-2', name: STORY_SUBMIT_TOOL_NAME, argumentsDelta: JSON.stringify({ content: '交接正文。' }) },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'tc-2', name: STORY_SUBMIT_TOOL_NAME, arguments: JSON.stringify({ content: '交接正文。' }) } },
    { type: 'finish', reason: { kind: 'tool-calls' } }
  ])
  assert.equal(withDelta.sent[0].snapshot.agyOverflowContextMode, 'chunked')
  assert.equal(withDelta.sent[0].snapshot.agyInlineContextOnly, undefined)
  assert.deepEqual(withDelta.appended, ['交接正文。'])
  assert.deepEqual(withDelta.finishState, { completed: true, cleanStop: false })
})

test('antigravity storyInputToolCall skips synthetic history rewriting and delivers context via real read_story_context hostStepTool', async () => {
  const stagedRequests = new Map()
  const contextTool = {
    name: STORY_CONTEXT_TOOL_NAME,
    description: '读取本轮剧情上下文',
    parameters: { type: 'object', properties: { query: { type: 'string' }, page: { type: 'number' } } }
  }
  const submitTool = {
    name: STORY_SUBMIT_TOOL_NAME,
    description: '提交正文',
    parameters: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] }
  }
  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      stagedRequests,
      storyOutputToolCall: async () => true,
      historyToolCall: async () => true,
      storyToolThinking: async () => false,
      modeFor: async () => 'story',
      visibleTools: async () => [STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME],
      callableTools: async () => [STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME],
      resolvePreset: async () => null,
      prepareTurn: async () => ({ ready: true, mode: 'story' }),
      appendFrame: () => ({ appended: true }),
      recordFrame: () => {}
    }
  })

  stagedRequests.set('sess-ctx', {
    mode: 'story',
    storyOutputToolCall: true,
    storyToolThinking: false,
    historyToolCall: true,
    historyLayout: 'envelope',
    callableToolNames: [STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME],
    frame: { frameId: 'f1', userInput: { projectedText: '第二轮行动' } }
  })

  const rawRequest = {
    sessionId: 'sess-ctx',
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    system: '角色卡与世界观设定内容',
    messages: [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮行动' }] },
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第一轮正文回复' }] },
      {
        role: 'user',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: '第二轮行动' },
          { type: 'image', mediaType: 'image/png', data: 'abc' }
        ]
      }
    ],
    tools: [submitTool, contextTool]
  }

  const projected = strategies.projectRequest(rawRequest)
  assert.equal(projected.agyStoryContextTool, true)
  assert.deepEqual(projected.hostStepTools, [STORY_CONTEXT_TOOL_NAME])
  assert.deepEqual(projected.hostHandoffTools, [STORY_SUBMIT_TOOL_NAME])
  // Synthetic envelope / history tool-call rewriting is skipped on antigravity.
  assert.equal(projected.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool-call')), false)

  const adapterState = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const adapted = projectAntigravityRequest(projected, adapterState, { isTavernGame: true })

  // Top-level system is cleared and user prompt is neutral while preserving image attachments.
  assert.equal(adapted.system, undefined)
  assert.equal(adapted.agyStoryContextTool, undefined)
  assert.deepEqual(adapted.hostStepTools, [STORY_CONTEXT_TOOL_NAME])
  assert.equal(adapted.messages.length, 1)
  assert.equal(adapted.messages[0].role, 'user')
  assert.match(adapted.messages[0].content[0].text, /read_story_context/)
  assert.match(adapted.messages[0].content[0].text, /submit_story/)
  assert.doesNotMatch(adapted.messages[0].content[0].text, /角色卡与世界观设定内容|第一轮正文回复|第二轮行动/)
  assert.equal(adapted.messages[0].content[1].type, 'image')

  // Executing `read_story_context` returns the full context (settings + history + current input) on fresh conversation.
  const tool = createStoryContextTool({
    readPayload: (sessionId, args) => readAntigravityStoryContext(adapterState, sessionId, args)
  })
  const execCtx = { agent: { session: { id: 'sess-ctx' } } }
  const firstPayload = await tool.execute({ query: 'current' }, execCtx)
  assert.match(firstPayload, /角色卡与世界观设定内容/)
  assert.match(firstPayload, /第一轮正文回复/)
  assert.match(firstPayload, /第二轮行动/)

  // Monotonic next turn only delivers incremental current input through `read_story_context`.
  const turn3 = projectAntigravityRequest({
    ...projected,
    messages: [
      ...rawRequest.messages,
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第二轮正文回复' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第三轮行动' }] }
    ]
  }, adapterState, { isTavernGame: true })
  assert.equal(turn3.agySessionLineage, undefined)
  const turn3Payload = await tool.execute({ page: 1 }, execCtx)
  assert.doesNotMatch(turn3Payload, /角色卡与世界观设定内容/)
  assert.doesNotMatch(turn3Payload, /第一轮正文回复/)
  assert.match(turn3Payload, /第三轮行动/)

  // Regenerating turn 3 mints a new lineage and re-delivers full settings + history via `read_story_context`.
  const turn3Regen = projectAntigravityRequest({
    ...projected,
    messages: [
      ...rawRequest.messages,
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第二轮正文回复' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第三轮行动' }] }
    ]
  }, adapterState, { isTavernGame: true })
  assert.match(turn3Regen.agySessionLineage, /^g1-\d+$/)
  const regenPayload = await tool.execute({ page: 1 }, execCtx)
  assert.match(regenPayload, /角色卡与世界观设定内容/)
  assert.match(regenPayload, /第二轮正文回复/)
  assert.match(regenPayload, /第三轮行动/)

  // Switching models must re-seed settings and history through `read_story_context`
  // instead of reusing the previous model's provider-side conversation.
  const modelSwitched = projectAntigravityRequest({
    ...projected,
    model: 'claude-opus-5-5',
    messages: [
      ...rawRequest.messages,
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第二轮正文回复' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第三轮行动' }] }
    ]
  }, adapterState, { isTavernGame: true })
  assert.match(modelSwitched.agySessionLineage, /^g2-\d+$/)
  const switchedPayload = await tool.execute({ page: 1 }, execCtx)
  assert.match(switchedPayload, /角色卡与世界观设定内容/)
  assert.match(switchedPayload, /第一轮正文回复/)
  assert.match(switchedPayload, /第三轮行动/)

  // Oversized context paginates cleanly across pages.
  const longText = Array.from({ length: 40 }, (_, i) => `第${i + 1}段：` + '长剧情内容'.repeat(200)).join('\n\n')
  const longAdapted = projectAntigravityRequest({
    ...projected,
    system: longText,
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续推进' }] }]
  }, adapterState, { isTavernGame: true })
  assert.match(longAdapted.messages[0].content[0].text, /共 \d+ 页/)
  const page1 = await tool.execute({ page: 1 }, execCtx)
  const page2 = await tool.execute({ page: 2 }, execCtx)
  assert.match(page1, /\[上下文第 1\//)
  assert.match(page1, /page: 2/)
  assert.match(page2, /\[上下文第 2\//)
})

test('antigravity forces a fresh explicit lineage on first regenerate after restart and strips poisoned safety banner history', async () => {
  const freshState = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const safetyBanner = '⚠ agent executor error: generating and executing: A response attempt was blocked by content safety filters: The prompt could not be submitted.'
  const adapted = projectAntigravityRequest({
    sessionId: 'sess-restarted',
    provider: 'antigravity',
    model: 'gemini-4-carbon',
    system: '设定内容',
    agyStoryContextTool: true,
    messages: [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '正常历史输入' }] },
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '正常历史正文' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '触发安全拦截的输入' }] },
      { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: safetyBanner }] },
      { role: 'user', source: { kind: 'plugin:dsh-tavern-regen', regenerationId: 'regen-1' }, content: [{ type: 'text', text: '重生成输入' }] }
    ]
  }, freshState, { isTavernGame: true })

  // Even on a brand-new adapter state (after restart), explicit regenerate never falls back to bare session key.
  assert.match(adapted.agySessionLineage, /^g1-\d+$/)
  const tool = createStoryContextTool({
    readPayload: (sessionId, args) => readAntigravityStoryContext(freshState, sessionId, args)
  })
  const payload = await tool.execute({ page: 1 }, { agent: { session: { id: 'sess-restarted' } } })
  assert.match(payload, /正常历史正文/)
  assert.match(payload, /重生成输入/)
  assert.doesNotMatch(payload, /agent executor error/)
})
