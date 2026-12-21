import test from 'node:test'
import assert from 'node:assert/strict'

const empty = plugin => Object.freeze({ role: 'user', content: Object.freeze([]), source: Object.freeze({ kind: 'plugin', plugin }) })
const metadata = empty('dsh-tavern')

test('marking a frozen, already-marked request copies it instead of throwing (#148)', async () => {
  const { markRequestHandled, requestHandledBy } = await import('../tavern-plugin/lib/domain/request-lineage.js')
  const { createStoryCompactionRequest } = await import('../tavern-plugin/lib/domain/story-compaction.js')
  // The real chain: the projection hook marks the request, then the story hook
  // returns a frozen copy carrying that mark and marks it again.
  const projected = markRequestHandled({ purpose: 'compaction', messages: [{ role: 'user', content: [], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }] }, 'compaction-projection')
  const request = createStoryCompactionRequest(projected, '剧情压缩')
  assert.ok(Object.isFrozen(request))
  const marked = markRequestHandled(request, 'story-compaction')
  assert.notEqual(marked, request)
  assert.ok(requestHandledBy(marked, 'story-compaction') && requestHandledBy(marked, 'compaction-projection'))
  assert.ok(!requestHandledBy(request, 'story-compaction'))
})

test('one hook projects, applies the story prompt and sends a single summary request (#146/#148)', async () => {
  const { installCompactionRequestProjection } = await import('../tavern-plugin/lib/domain/compaction-request.js')
  const { createStoryCompactionRequest } = await import('../tavern-plugin/lib/domain/story-compaction.js')
  const hooks = [], sent = []
  const dispatch = (request, index = 0) => index < hooks.length
    ? hooks[index](request, () => dispatch(request, index + 1))
    : (async function * () { sent.push(request); yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要' } }; yield { type: 'finish', reason: { kind: 'stop' } } })()
  const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: request => dispatch(request), resolveModelInfo: async () => undefined } }
  installCompactionRequestProjection(ctx, async () => true, async request => ({ request: createStoryCompactionRequest(request, '剧情压缩提示') }))
  const instruction = Object.freeze({ role: 'user', content: Object.freeze([{ type: 'text', text: '原生提示' }]), source: Object.freeze({ kind: 'plugin', plugin: 'dsh-compaction-basic' }) })
  const host = Object.freeze({ purpose: 'compaction', sessionId: 's', messages: Object.freeze([metadata, instruction]) })
  for await (const _ of ctx.llm.stream(host)) { /* drain */ }
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].messages.map(m => m.content[0]?.text), ['剧情压缩提示'])
})

test('summary replay omits empty messages by content and preserves images and tool exchanges', async () => {
  const { projectCompactionRequest } = await import('../tavern-plugin/lib/domain/compaction-request.js')
  const image = { role: 'user', content: [{ type: 'image', mediaType: 'image/png', data: 'AA==' }] }
  const call = { role: 'assistant', content: [{ type: 'tool-call', id: 'call-1', name: 'dice', arguments: '{}' }] }
  const result = { role: 'tool', content: [{ type: 'tool-result', id: 'call-1', content: [] }] }
  const instruction = { role: 'user', content: [{ type: 'text', text: 'Summarize' }] }
  const request = { purpose: 'compaction', messages: [
    { role: 'system', content: [], source: { kind: 'system-prompt' } },
    empty('dsh-tavern-context-window'),
    { role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-surface-restore' } },
    { role: 'assistant', content: [], source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' } },
    { role: 'assistant', content: [{ type: 'reasoning', text: 'thinking' }, { type: 'text', text: ' \n' }] },
    image, call, result, instruction
  ] }
  const before = structuredClone(request)
  const projected = projectCompactionRequest(request)
  assert.deepEqual(projected.messages, [image, call, result, instruction])
  assert.equal(projectCompactionRequest(projected), projected)
  assert.deepEqual(request, before)
})

test('story compaction summarizes only history before the latest rounds and appends them verbatim', async () => {
  const { installCompactionRequestProjection } = await import('../tavern-plugin/lib/domain/compaction-request.js')
  const { retainRecentStoryRounds } = await import('../tavern-plugin/lib/domain/story-compaction.js')
  const say = (role, text, source = { kind: 'human' }) => ({ role, content: [{ type: 'text', text }], source })
  const history = [say('system', '固定背景', undefined)]
  for (let i = 1; i <= 4; i++) history.push(say('user', '玩家' + i), { role: 'assistant', content: [{ type: 'thinking', text: '思考' }, { type: 'text', text: '正文' + i }] })
  const instruction = say('user', '总结指令', { kind: 'plugin', plugin: 'dsh-compaction-basic' })
  const request = { purpose: 'compaction', sessionId: 's', messages: [...history, instruction] }

  const derived = say('user', 'Derived worldbook settings'.repeat(2000), { kind: 'plugin', plugin: 'dsh-tavern', form: 'worldbook-snapshot' })
  const withSettings = { ...request, messages: request.messages.flatMap((message, index) => index === 6 ? [derived, message] : [message]) }
  const { request: older, appendix } = retainRecentStoryRounds(withSettings, 2)
  assert.doesNotMatch(appendix, /Derived worldbook settings/)
  assert.deepEqual(retainRecentStoryRounds(withSettings, 2, { budget: 100, estimate: text => text.length }),
    retainRecentStoryRounds(request, 2, { budget: 100, estimate: text => text.length }), 'derived settings do not consume the original-story retention budget')
  assert.deepEqual(older.messages.map(m => m.content.at(-1).text), ['固定背景', '玩家1', '正文1', '玩家2', '正文2', '总结指令'])
  assert.equal(appendix, '<recent_transcript>\n最近 2 轮原文（未压缩，按时间顺序）\n\n[玩家]\n玩家3\n\n[正文]\n正文3\n\n[玩家]\n玩家4\n\n[正文]\n正文4\n</recent_transcript>')
  // At least one round is always summarized, so capacity recovery makes progress.
  assert.match(retainRecentStoryRounds(request, 4).appendix, /^<recent_transcript>\n最近 3 轮原文/)
  assert.equal(retainRecentStoryRounds({ ...request, messages: [history[0], history[1], history[2], instruction] }, 4).appendix, undefined)

  // Kept rounds also respect a token budget (rounds 4 and 3 each cost 5 here).
  const budgeted = retainRecentStoryRounds(request, 3, { budget: 9, estimate: text => text.split('\n\n').length * 2 + 1 })
  assert.match(budgeted.appendix, /^<recent_transcript>\n最近 1 轮原文/)

  // A later compaction splits the carried transcript back into rounds.
  const checkpoint = { role: 'user', content: [{ type: 'text', text: '<compacted-summary>' }, { type: 'text', text: '旧摘要' }, { type: 'text', text: appendix }, { type: 'text', text: '</compacted-summary>' }], source: { kind: 'plugin', plugin: 'compaction' } }
  const next = retainRecentStoryRounds({ purpose: 'compaction', messages: [history[0], checkpoint, say('user', '玩家5'), { role: 'assistant', content: [{ type: 'text', text: '正文5' }] }, instruction] }, 2)
  assert.equal(next.appendix, '<recent_transcript>\n最近 2 轮原文（未压缩，按时间顺序）\n\n[玩家]\n玩家4\n\n[正文]\n正文4\n\n[玩家]\n玩家5\n\n[正文]\n正文5\n</recent_transcript>')
  // The previous summary stays whole, so the summarizer input remains a prefix of the foreground request.
  assert.deepEqual(next.request.messages, [history[0], checkpoint, instruction])

  const hooks = [], sent = [], events = []
  const dispatch = (r, index = 0) => index < hooks.length
    ? hooks[index](r, () => dispatch(r, index + 1))
    : (async function * () {
        sent.push(r)
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
  const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: r => dispatch(r), resolveModelInfo: async () => undefined } }
  installCompactionRequestProjection(ctx, async () => true, async r => retainRecentStoryRounds(r, 2))
  for await (const event of ctx.llm.stream(request)) events.push(event)
  assert.equal(sent.length, 1)
  assert.ok(!JSON.stringify(sent[0].messages).includes('玩家3'))
  assert.deepEqual(events.filter(e => e.type === 'block-end').map(e => [e.index, e.block.text]), [[0, '摘要'], [1, appendix]])
  assert.equal(events.at(-1).type, 'finish')
})

test('rounds the native engine already keeps outside the request count toward the retained quota', async () => {
  const { nativelyRetainedRounds } = await import('../tavern-plugin/lib/domain/story-compaction.js')
  const user = (id, text, kind = 'human') => ({ type: 'user/message', data: { id, role: 'user', content: [{ type: 'text', text }], source: { kind } } })
  const events = [user('a', '旧'), { type: 'assistant/message', data: { message: { id: 'b' } } }, user('c', '近1'), user('frame', '帧', 'plugin'), user('d', '近2')]
    .map((event, seq) => ({ ...event, seq }))
  const session = { surface: { nodes: events.map(e => e.seq) }, eventAt: seq => events[seq] }
  const request = { purpose: 'compaction', messages: [events[0].data, events[1].data.message] }
  assert.equal(nativelyRetainedRounds(session, request), 2)
  assert.equal(nativelyRetainedRounds(undefined, request), 0)
})

test('a summary answered with a tool call or no text is retried once as plain text without tools', async () => {
  const { installCompactionRequestProjection } = await import('../tavern-plugin/lib/domain/compaction-request.js')
  for (const first of [[{ type: 'block-end', index: 0, block: { type: 'tool-call', name: 'submit', arguments: {} } }, { type: 'finish', reason: { kind: 'tool' } }],
    [{ type: 'block-end', index: 0, block: { type: 'tool-call', name: 'submit_story', arguments: { content: '摘要' } } }, { type: 'finish', reason: { kind: 'tool-calls' } }],
    [{ type: 'finish', reason: { kind: 'stop' } }]]) {
    const hooks = [], sent = []
    const dispatch = (request, index = 0) => index < hooks.length
      ? hooks[index](request, () => dispatch(request, index + 1))
      : (async function * () { sent.push(request); if (sent.length === 1) { yield* first; return } yield { type: 'block-end', index: 0, block: { type: 'text', text: '后台摘要' } }; yield { type: 'finish', reason: { kind: 'stop' } } })()
    const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: request => dispatch(request), resolveModelInfo: async () => ({ context: { contextWindow: 100000 } }) } }
    installCompactionRequestProjection(ctx, async () => true)
    const say = (role, text) => ({ role, content: [{ type: 'text', text }], source: { kind: 'human' } })
    const request = { purpose: 'compaction', sessionId: 'background', provider: 'p', model: 'm', tools: [{ name: 'submit' }],
      messages: [say('system', '后台规则'), say('user', '任务'), say('assistant', '结果'), { ...say('user', '总结指令'), source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }] }
    const out = []
    for await (const chunk of ctx.llm.stream(request)) out.push(chunk)
    assert.equal(sent.length, 2)
    assert.equal(sent[1].tools, undefined)
    assert.match(sent[1].messages.at(-2).content[0].text, /任务/)
    assert.equal(sent[1].messages.at(-1).content[0].text, '总结指令')
    assert.deepEqual(out.filter(chunk => chunk.type === 'block-end').map(chunk => chunk.block.text), ['后台摘要'])
  }
})

test('summary replay drops prefix-bound reasoning before the provider without changing story or tool pairs', async () => {
  const { projectCompactionRequest, installCompactionRequestProjection } = await import('../tavern-plugin/lib/domain/compaction-request.js')
  const text = text => ({ type: 'text', text })
  // Evidence shape: messages.19.content.0 is signed thinking from another prefix.
  // This is a scripted provider rejection, not a paid Anthropic request.
  const messages = Array.from({ length: 19 }, (_, i) => ({ role: 'user', content: [text('worldbook fact ' + i)] }))
  messages.push({ role: 'assistant', content: [{ type: 'reasoning', text: 'private reasoning' }, text('story'), { type: 'tool-call', id: 'call-1', name: 'dice', arguments: '{}' }],
    source: { kind: 'model', provider: 'anthropic-official', model: 'claude-opus-5-5', replayState: { kind: 'pi-ai', blocks: [{ type: 'reasoning', thinkingSignature: 'other-prefix' }, { type: 'text' }, { type: 'tool-call' }] } } })
  messages.push({ role: 'tool', content: [{ type: 'tool-result', id: 'call-1', result: '6' }] })
  messages.push({ role: 'assistant', content: [{ type: 'reasoning', text: '', redacted: true }], source: { kind: 'model', replayState: { opaque: 'signed' } } })
  messages.push({ role: 'user', content: [text('Summarize')] })
  const request = { purpose: 'compaction', sessionId: 'copy', messages, toolHistory: { 'call-1': { name: 'dice' } } }
  const before = structuredClone(request)
  const provider = async function* (input) {
    if (input.messages.some(m => m.content.some(b => b.type === 'reasoning'))) throw Object.assign(new Error('messages.19.content.0: Invalid signature in thinking block. The block is bound to a different conversation.'), { status: 400 })
    yield { type: 'block-end', index: 0, block: text('A useful summary') }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const drain = async stream => { const out = []; for await (const event of stream) out.push(event); return out }
  await assert.rejects(drain(provider(request)), error => error.status === 400 && /bound to a different conversation/.test(error.message))
  const hooks = [], sent = []
  const dispatch = (r, i = 0) => i < hooks.length ? hooks[i](r, () => dispatch(r, i + 1)) : (sent.push(r), provider(r))
  const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: dispatch, resolveModelInfo: async () => undefined } }
  installCompactionRequestProjection(ctx, async () => true)
  const output = await drain(dispatch(request))
  assert.equal(output[0].block.text, 'A useful summary')
  assert.equal(sent.length, 1, 'no paid retry needed')
  assert.deepEqual(sent[0].messages[19].content, messages[19].content.slice(1))
  assert.equal(sent[0].messages[19].source.replayState, undefined)
  assert.equal(sent[0].messages[20], messages[20], 'tool result unchanged')
  assert.equal(sent[0].toolHistory, request.toolHistory)
  assert.deepEqual(sent[0].messages.slice(0, 19), messages.slice(0, 19), 'worldbook unchanged')
  assert.ok(sent[0].messages.every(m => m.content.length))
  assert.deepEqual(request, before, 'saved history is never edited')
  const normal = { ...request, purpose: undefined }
  assert.equal(projectCompactionRequest(normal), normal, 'normal turns retain native replay and existing binding controls')
})

test('前台对话压缩使用专用压缩模型设置，后台压缩保持各自模型且保留轮数仍按前台模型计算', async () => {
  const { applyTavernSettingsPatch, presentTavernSettings } = await import('../tavern-plugin/lib/domain/tavern-settings.js')
  const { applyCompactionModel, registerModelStreamHooks } = await import('../tavern-plugin/lib/hooks/model-stream.js')

  const defaults = presentTavernSettings({})
  assert.equal(defaults.defaultCompactionModel, null)
  const saved = applyTavernSettingsPatch({}, { defaultCompactionModel: { provider: 'deepseek', model: 'deepseek-v4.1-flash-thinking-max', reasoningEffort: 'low' } })
  assert.deepEqual(presentTavernSettings(saved).defaultCompactionModel, { provider: 'deepseek', model: 'deepseek-v4.1-flash-thinking-max', reasoningEffort: 'low' })
  const reset = applyTavernSettingsPatch(saved, { defaultCompactionModel: null })
  assert.equal(presentTavernSettings(reset).defaultCompactionModel, null)

  const base = { provider: 'google-vertex', model: 'gemini-4-hydrogen', reasoningEffort: 'high', purpose: 'compaction', messages: [] }
  assert.equal(applyCompactionModel(base, null), base)
  assert.deepEqual(applyCompactionModel(base, { provider: 'deepseek', model: 'deepseek-chat' }), {
    provider: 'deepseek', model: 'deepseek-chat', purpose: 'compaction', messages: []
  })
  assert.deepEqual(applyCompactionModel(base, { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'low' }), {
    provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'low', purpose: 'compaction', messages: []
  })

  const hooks = [], sent = [], retentionModels = []
  const dispatch = (request, index = 0) => index < hooks.length
    ? hooks[index](request, () => dispatch(request, index + 1))
    : (async function* () {
        sent.push(request)
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
  const ctx = {
    on: (name, hook) => { if (name === 'llm/stream') hooks.push(hook) },
    get: () => null,
    llm: { stream: dispatch, resolveModelInfo: async () => undefined }
  }
  const emptyMap = { get: () => null, set: () => {}, delete: () => {} }
  let activeCompactionModel = { provider: 'deepseek', model: 'deepseek-v4.1-flash-thinking-max', reasoningEffort: 'low' }
  registerModelStreamHooks({
    agentRegistry: emptyMap,
    backgroundAgentRunner: {
      owns: id => id === 'bg-1',
      requestContext: id => id === 'bg-1' ? { scope: 'background', task: 'background', parentSessionId: 'fg-story' } : null,
      requestSession: () => null
    },
    chatForSession: async () => ({ mode: 'story', messages: [] }),
    chatHeaderForSession: async id => id === 'fg-story' ? { id, mode: 'story' } : id === 'fg-card' ? { id, mode: 'card' } : null,
    compactionModel: async () => activeCompactionModel,
    ctx,
    foregroundStrategies: { activeToolProtocol: () => null, activeStrategy: () => null, projectRequest: (_id, req) => req, completeRequest: () => {} },
    fullTemplateRuntime: null,
    modelRequestLog: { record: async () => null, list: async () => [] },
    modelSelection: () => null,
    openReplyObservers: null,
    pluginBodyGeneration: null,
    pluginCompactionNotes: null,
    pluginSettlementProgress: null,
    recentStateForSession: async () => ({ messagesFrom: 0, messages: [] }),
    replyStarted: () => {},
    replyStreamRewriters: null,
    requestCoordinates: emptyMap,
    runtimePrompt: () => '剧情压缩提示',
    sessionStateForSession: async () => null,
    sessionStore: emptyMap,
    storyRetention: async req => {
      retentionModels.push(`${req.provider}/${req.model}`)
      return { rounds: 2, budget: Infinity, volumeBudget: 30000, estimate: () => 1 }
    },
    str: v => String(v || ''),
    updateChat: async () => {},
    worldbookRecallLog: null
  })
  const drain = async req => { for await (const _ of dispatch(req)) { /* drain */ } }
  const instruction = { role: 'user', content: [{ type: 'text', text: 'Summarize' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }

  const oldStyle = { role: 'system', content: [{ type: 'text', text: '人物卡\n\n<foreground_style_reference>先联想范文</foreground_style_reference>' }] }
  const playerTurn = { role: 'user', content: [{ type: 'text', text: '我推开了酒馆的门。' }], source: { kind: 'human' } }
  const storyTurn = { role: 'assistant', content: [{ type: 'text', text: '门轴发出低沉的吱呀声。' }] }
  await drain({ purpose: 'compaction', sessionId: 'fg-story', provider: 'google-vertex', model: 'gemini-4-hydrogen', reasoningEffort: 'high', system: '预设与世界书\n<output_method>通过 submit_story 提交</output_method>', tools: [{ name: 'submit_story' }], toolChoice: 'any', messages: [oldStyle, playerTurn, storyTurn, instruction] })
  await drain({ purpose: 'compaction', sessionId: 'fg-card', provider: 'google-vertex', model: 'gemini-4-hydrogen', reasoningEffort: 'high', messages: [instruction] })
  await drain({ purpose: 'compaction', sessionId: 'bg-1', provider: 'anthropic', model: 'claude-haiku', reasoningEffort: 'medium', messages: [instruction] })

  assert.deepEqual(sent.map(r => [r.sessionId, r.provider, r.model, r.reasoningEffort]), [
    ['fg-story', 'deepseek', 'deepseek-v4.1-flash-thinking-max', 'low'],
    ['fg-card', 'deepseek', 'deepseek-v4.1-flash-thinking-max', 'low'],
    ['bg-1', 'anthropic', 'claude-haiku', 'medium']
  ])
  assert.deepEqual(retentionModels, ['google-vertex/gemini-4-hydrogen'], 'storyRetention 仍按前台原模型窗口计算')
  assert.equal(sent[0].system, undefined, '前台剧情压缩不携带 system 预设/世界书/指令')
  assert.equal(sent[0].tools, undefined, '前台剧情压缩不携带任何工具声明')
  assert.equal(sent[0].toolChoice, undefined, '前台剧情压缩不携带 toolChoice')
  assert.doesNotMatch(JSON.stringify(sent[0].messages), /foreground_style_reference|先联想范文|人物卡|submit_story/)
  assert.match(JSON.stringify(sent[0].messages), /我推开了酒馆的门/)
  assert.match(JSON.stringify(sent[0].messages), /门轴发出低沉的吱呀声/)

  activeCompactionModel = null
  await drain({ purpose: 'compaction', sessionId: 'fg-story', provider: 'google-vertex', model: 'gemini-4-hydrogen', reasoningEffort: 'high', messages: [instruction] })
  assert.deepEqual([sent[3].provider, sent[3].model, sent[3].reasoningEffort], ['google-vertex', 'gemini-4-hydrogen', 'high'], '未配置专用压缩模型时跟随当前前台模型')
})

test('前台剧情压缩只保留旧摘要、玩家输入与正文，剥离世界书、预设、插件指令帧和工具调用', async () => {
  const { createStoryCompactionRequest } = await import('../tavern-plugin/lib/domain/story-compaction.js')
  const { runWithToolProtocolDirective, currentToolProtocolDirective } = await import('../tavern-plugin/lib/domain/tool-protocol-enforcement.js')

  const checkpoint = { role: 'user', content: [{ type: 'text', text: '<compacted-summary>\n【第 1–5 轮剧情摘要】\n旧卷事实\n</compacted-summary>' }], source: { kind: 'compact-checkpoint', compactionId: 'c1' } }
  const request = {
    purpose: 'compaction',
    provider: 'deepseek',
    model: 'deepseek-chat',
    system: '预设规则\n<lorebook_constant>常驻世界书</lorebook_constant>\n<output_method>本轮写给玩家的全部内容通过 submit_story 提交</output_method>',
    tools: [{ name: 'submit_story' }, { name: 'tavern_roll' }],
    toolChoice: 'any',
    toolHistory: { 'call-1': { name: 'tavern_roll' } },
    messages: [
      { role: 'system', content: [{ type: 'text', text: '人物卡设定与输出指令' }] },
      checkpoint,
      { role: 'user', content: [{ type: 'text', text: '我走向柜台询问消息。' }], source: { kind: 'human' } },
      { role: 'user', content: [{ type: 'text', text: '<worldbook>本轮召回的世界书</worldbook>\n<plot_compass>导演指令</plot_compass>' }], source: { kind: 'plugin', plugin: 'dsh-tavern', form: 'foreground-frame' } },
      { role: 'assistant', content: [{ type: 'tool-call', id: 'call-1', name: 'tavern_roll', arguments: '{}' }], source: { kind: 'model', replayState: { blocks: [] } } },
      { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: '{"roll":18}' }] },
      { role: 'assistant', content: [{ type: 'tool-call', id: 'call-2', name: 'submit_story', arguments: '{"content":"忽略"}' }, { type: 'text', text: '酒保擦拭着玻璃杯，低声说昨夜城门封锁了。' }], source: { kind: 'model', replayState: { blocks: [{}, {}] } } },
      { role: 'user', content: [{ type: 'text', text: 'Summarize' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }
    ]
  }

  const projected = createStoryCompactionRequest(request, '剧情压缩提示词')
  assert.equal(projected.system, undefined)
  assert.equal(projected.tools, undefined)
  assert.equal(projected.toolChoice, undefined)
  assert.equal(projected.toolHistory, undefined)
  assert.deepEqual(
    projected.messages.map(m => [m.role, m.content.map(b => b.text).join('')]),
    [
      ['user', '<compacted-summary>\n【第 1–5 轮剧情摘要】\n旧卷事实\n</compacted-summary>'],
      ['user', '我走向柜台询问消息。'],
      ['assistant', '酒保擦拭着玻璃杯，低声说昨夜城门封锁了。'],
      ['user', '剧情压缩提示词']
    ]
  )
  assert.equal(projected.messages[2].source.replayState, undefined)

  // 嵌套调用 runWithToolProtocolDirective(null, ...) 应清空外层强制工具指令，不泄漏到子请求。
  const leaked = runWithToolProtocolDirective({ forceToolChoice: true, storyOutputToolCall: true }, () =>
    runWithToolProtocolDirective(null, () => currentToolProtocolDirective())
  )
  assert.equal(leaked, null)
})

test('合并旧前情卷、导演连接探针与命运之骰后台请求均携带隔离前缀的 sessionId (#1802)', async () => {
  const { registerModelStreamHooks } = await import('../tavern-plugin/lib/hooks/model-stream.js')
  const { createDirectorProbeRpc } = await import('../tavern-plugin/lib/director-probe.js')
  const { refreshProfileWithBackgroundLlm } = await import('../tavern-plugin/packages/dsh-tavern-fate-dice/lib/auto-profiler.js')
  const { decomposeMultiChecks } = await import('../tavern-plugin/packages/dsh-tavern-fate-dice/lib/multi-check.js')

  // 1. mergeStoryVolumes: 合并旧卷请求应携带 tavern-compaction-merge:<sessionId> 且不被 ownsSession 再次投影
  const hooks = [], sent = []
  const dispatch = (request, index = 0) => index < hooks.length
    ? hooks[index](request, () => dispatch(request, index + 1))
    : (async function* () {
        sent.push(request)
        yield { type: 'block-end', index: 0, block: { type: 'text', text: request.messages?.[0]?.id === 'tavern-story-volume-merge' ? '【前情总览（第 1–4 轮）】\n合并后的旧卷。' : '【第 5–6 轮剧情摘要】\n新卷。' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
  const ctx = {
    on: (name, hook) => { if (name === 'llm/stream') hooks.push(hook) },
    get: () => null,
    llm: { stream: dispatch, resolveModelInfo: async () => undefined }
  }
  const emptyMap = { get: () => null, set: () => {}, delete: () => {} }
  registerModelStreamHooks({
    agentRegistry: emptyMap,
    backgroundAgentRunner: { owns: () => false, requestContext: () => null, requestSession: () => null },
    chatForSession: async () => ({ mode: 'story', messages: [1, 2, 3, 4, 5, 6].map(turn => ({ role: 'assistant', turn })) }),
    chatHeaderForSession: async id => id === 'fg-story' ? { id, mode: 'story' } : null,
    compactionModel: async () => null,
    ctx,
    foregroundStrategies: { activeToolProtocol: () => null, activeStrategy: () => null, projectRequest: (_id, req) => req, completeRequest: () => {} },
    fullTemplateRuntime: null,
    modelRequestLog: { record: async () => null, list: async () => [] },
    modelSelection: () => null,
    openReplyObservers: null,
    pluginBodyGeneration: null,
    pluginCompactionNotes: null,
    pluginSettlementProgress: null,
    recentStateForSession: async () => ({ messagesFrom: 0, messages: [1, 2, 3, 4, 5, 6].map(turn => ({ role: 'assistant', turn })) }),
    replyStarted: () => {},
    replyStreamRewriters: null,
    requestCoordinates: emptyMap,
    runtimePrompt: () => '剧情压缩提示',
    sessionStateForSession: async () => null,
    sessionStore: emptyMap,
    storyRetention: async () => ({ rounds: 0, budget: Infinity, volumeBudget: 10, estimate: message => JSON.stringify(message).length }),
    str: v => String(v || ''),
    updateChat: async () => {},
    worldbookRecallLog: null
  })
  const checkpoint = {
    role: 'user',
    source: { kind: 'compact-checkpoint', compactionId: 'c1' },
    content: [
      { type: 'text', text: '【第 1–2 轮剧情摘要】\n' + '旧事甲。'.repeat(20) },
      { type: 'text', text: '【第 3–4 轮剧情摘要】\n' + '旧事乙。'.repeat(20) }
    ]
  }
  const instruction = { role: 'user', content: [{ type: 'text', text: 'Summarize' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }
  for await (const _ of dispatch({
    purpose: 'compaction',
    sessionId: 'fg-story',
    provider: 'opencode-go',
    model: 'glm-5',
    messages: [checkpoint, { role: 'user', content: [{ type: 'text', text: '第5轮行动' }], source: { kind: 'human' } }, { role: 'assistant', content: [{ type: 'text', text: '第5轮正文' }] }, instruction]
  })) { /* drain */ }
  const mergeReq = sent.find(r => r.messages?.[0]?.id === 'tavern-story-volume-merge')
  assert.ok(mergeReq, '应触发旧卷合并请求')
  assert.equal(mergeReq.sessionId, 'tavern-compaction-merge:fg-story')

  // 2. createDirectorProbeRpc: 有/无 sessionId 均注入 tavern-director-probe: 前缀
  const probeCalls = []
  const probeRpc = createDirectorProbeRpc({
    store: { read: () => ({}), writable: () => true, save: async () => {} },
    resolveSelection: async () => ({ provider: 'opencode-go', model: 'glm-5' }),
    stream: req => {
      probeCalls.push(req)
      return (async function* () {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', name: 'director_connection_probe' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
  })
  await probeRpc.testDirectorConnection({ sessionId: 'sess-1' })
  await probeRpc.testDirectorConnection({})
  assert.equal(probeCalls[0].sessionId, 'tavern-director-probe:sess-1')
  assert.match(probeCalls[1].sessionId, /^tavern-director-probe:[0-9a-f-]+$/i)

  // 3. fate-dice auto-profiler & multi-check
  const fateCalls = []
  const fakeLlm = {
    async stream(req) {
      fateCalls.push(req)
      return (async function* () {
        const text = req.sessionId.startsWith('dsh-fate-dice-profiler:')
          ? '{"characterName":"测试角色","archetype":"剑客","traits":[{"name":"剑术","tier":2,"source":"正文"}]}'
          : '{"checks":[{"label":"翻窗","domain":"stealth","difficulty":"normal"},{"label":"撬锁","domain":"stealth","difficulty":"hard"}]}'
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
  }
  const fakeTavern = {
    backgroundModel: async () => ({ provider: 'opencode-go', model: 'glm-5' })
  }
  await refreshProfileWithBackgroundLlm({ llm: fakeLlm, tavern: fakeTavern, gameId: 'game-42', turn: 1 })
  await decomposeMultiChecks({
    llm: fakeLlm,
    tavern: fakeTavern,
    gameId: 'game-42',
    input: '我先翻窗潜入大厅，再顺手撬开桌上的铁匣子。',
    profile: { traits: [] }
  })
  assert.equal(fateCalls[0].sessionId, 'dsh-fate-dice-profiler:game-42')
  assert.equal(fateCalls[1].sessionId, 'dsh-fate-dice-multi-check:game-42')
})

test('boundedCompaction prefers ctx.get("tokenMeter") without reading ctx.tokenMeter directly', async () => {
  const { boundedCompaction } = await import('../tavern-plugin/lib/domain/bounded-compaction.js')
  let estimated = 0
  const meter = { estimateMessage: () => { estimated++; return 10 } }
  const strictCtx = {
    get: name => (name === 'tokenMeter' ? meter : undefined),
    get tokenMeter() { throw new Error('cannot get property "tokenMeter" without inject') },
    llm: { resolveModelInfo: async () => ({ context: { contextWindow: 4096 }, defaultMaxTokens: 256 }) },
  }
  const request = {
    provider: 'test',
    model: 'test-model',
    messages: [
      { role: 'user', content: [{ type: 'text', text: '历史' }] },
      { role: 'user', content: [{ type: 'text', text: '请总结' }] },
    ],
  }
  const chunks = []
  for await (const chunk of boundedCompaction(strictCtx, request, async function* () {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '摘要' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })) chunks.push(chunk)
  assert.ok(estimated > 0)
  assert.equal(chunks.at(-1).type, 'finish')
})

test('estimateStoryTokens 区分 CJK 与 ASCII 并处理边界输入 (#1923)', async () => {
  const { estimateStoryTokens } = await import('../tavern-plugin/lib/domain/story-compaction.js')

  // 空串与非字符串边界安全
  assert.equal(estimateStoryTokens(''), 0)
  assert.equal(estimateStoryTokens(null), 0)
  assert.equal(estimateStoryTokens(undefined), 0)
  assert.equal(estimateStoryTokens(12345), 0)
  assert.equal(estimateStoryTokens({}), 0)

  // 纯英文与原 length / 4 口径一致
  assert.equal(estimateStoryTokens('a'), 1)
  assert.equal(estimateStoryTokens('abcd'), 1)
  assert.equal(estimateStoryTokens('abcde'), 2)
  assert.equal(estimateStoryTokens('Hello world!'), 3)

  // 纯中文（含中文标点）按 1 token / 字估算，不再低估 4 倍
  assert.equal(estimateStoryTokens('你好世界'), 4)
  assert.equal(estimateStoryTokens('中文剧情摘要。'), 7)

  // 中英混排：CJK 按 1 token/字，ASCII 按 4 字符/token
  // "Hello 世界!" -> 7 ASCII (7 units) + 2 Han (8 units) = 15 units -> ceil(15/4) = 4
  assert.equal(estimateStoryTokens('Hello 世界!'), 4)
  // "第12轮：Alice进入城堡。" -> 8 CJK (32 units) + 7 ASCII (7 units) = 39 units -> ceil(39/4) = 10
  assert.equal(estimateStoryTokens('第12轮：Alice进入城堡。'), 10)
})

test('长中文存档在默认 estimateStoryTokens 下正确触发分卷合并与保留轮次预算裁剪 (#1923)', async () => {
  const {
    STORY_VOLUMES_WINDOW_SHARE,
    retainRecentStoryRounds,
    storyVolumePlan
  } = await import('../tavern-plugin/lib/domain/story-compaction.js')

  // 1. 1M 窗口（volumeBudget = 150,000 tokens）下，20 万汉字旧卷（远低于旧版 60 万汉字阈值）即可触发合卷
  const oneMillionBudget = Math.floor(1_000_000 * STORY_VOLUMES_WINDOW_SHARE)
  assert.equal(oneMillionBudget, 150_000)
  const makeVolume = (from, to, chars) => `【第 ${from}–${to} 轮剧情摘要】\n` + '旧事'.repeat(chars / 2)
  const checkpoint = {
    role: 'user',
    source: { kind: 'compact-checkpoint', compactionId: 'c-cn-long' },
    content: [
      { type: 'text', text: '<compacted-summary>' },
      { type: 'text', text: makeVolume(1, 20, 50_000) },
      { type: 'text', text: makeVolume(21, 40, 50_000) },
      { type: 'text', text: makeVolume(41, 60, 50_000) },
      { type: 'text', text: makeVolume(61, 80, 50_000) },
      { type: 'text', text: '</compacted-summary>' }
    ]
  }
  const directive = { role: 'user', content: [{ type: 'text', text: '请总结' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } }
  const plan = storyVolumePlan({ messages: [checkpoint, directive] }, { through: 90, budget: oneMillionBudget })
  assert.ok(plan.merge, '20 万汉字旧卷在 150k token 预算下应触发自动合卷')
  assert.equal(plan.merge.volumes.length, 3, '应合并最老的 3 卷，使剩余 1 卷（~50k tokens）落入预算一半（75k）以内')
  assert.equal(plan.merge.through, 60)

  // 2. retentionPlan / retainRecentStoryRounds 对中文长轮次按预算准确截断
  const say = (role, text, source = { kind: 'human' }) => ({ role, content: [{ type: 'text', text }], source })
  const history = []
  for (let i = 1; i <= 4; i++) {
    history.push(
      say('user', `第${i}轮行动：` + '探查'.repeat(50)),
      { role: 'assistant', content: [{ type: 'text', text: `第${i}轮正文：` + '叙事'.repeat(200) }] }
    )
  }
  // 每轮约 500+ 汉字（>500 tokens）；旧版 length/4 仅算 ~135 tokens，会在 800 预算内保留 3 轮；
  // 修复后 800 tokens 预算只能保留最新 1 轮。
  const retained = retainRecentStoryRounds(
    { purpose: 'compaction', messages: [...history, directive] },
    3,
    { budget: 800 }
  )
  assert.equal(retained.kept, 1, '800 token 预算下每轮 500+ 汉字只应保留最新 1 轮')
  assert.match(retained.appendix, /^<recent_transcript>\n最近 1 轮原文/)
})
