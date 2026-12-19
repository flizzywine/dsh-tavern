import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { STORY_SUBMIT_TOOL_NAME } from '../tavern-plugin/lib/domain/story-tool-submission.js'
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
