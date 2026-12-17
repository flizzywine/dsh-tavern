// tagged English defaults; retain protocol, payload, cache and budget assertions.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCandidateGenerator, extractForegroundStoryChoices, foregroundCandidatePrompt } from '../tavern-plugin/lib/domain/candidate-generation.js'
import { backgroundTaskPrompt } from '../tavern-plugin/lib/domain/background-task-prompt.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createBoundScriptActivation } from '../tavern-plugin/lib/domain/bound-script-activation.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { prompt } from '../tavern-plugin/lib/prompt-catalog.js'

const storyChoices = [
  { type: 'action', text: '走到窗边仔细观察街上的动静' },
  { type: 'action', text: '压低声音询问阿芙拉钟楼的线索' },
  { type: 'action', text: '检查桌上残留的泥水和脚印痕迹' },
  { type: 'action', text: '推开后门沿着雨中的马蹄印追踪' },
  { type: 'scene', text: '场景切换到午夜钟楼下的狭窄石巷' }
]

function script() {
  return {
    title: '银铃', importedAt: 1,
    chunks: [
      { id: 'chunk-00001', order: 0, text: '旅店相遇。' },
      { id: 'chunk-00002', order: 1, text: '雨夜追踪。' },
      { id: 'chunk-00003', order: 2, text: '钟楼对峙。' }
    ]
  }
}

function harness({ mode = 'story', taskProjection = false, outputs, initialCandidates, initialCandidateAgent, initialSettleStatus, messages, initialScriptCursor = 0, scriptData, cardData, macroState, waitUntilSettled, writeChatHook, modelSelection, planHook, worldBookContext, expandedCandidates, guideSections, allowLateBinding = false, sessionFor }) {
  const continuity = createScriptContinuity()
  const activeScript = scriptData || script()
  let hasBinding = mode === 'script'
  const scriptState = mode === 'script' ? continuity.start(activeScript, initialScriptCursor) : null
  let chat = {
    id: 'chat-1', sessionId: 'session-1', cardId: 'card-1', mode, messages: messages || [{ role: 'assistant', text: '雨水敲着窗。' }],
    scriptState,
    settleStatus: initialSettleStatus || 'idle',
    macroState: macroState || { userName: 'User', local: {}, global: {} }
  }
  if (allowLateBinding) chat.cardPath = 'cards/test.json'
  if (initialCandidates !== undefined) chat.candidates = structuredClone(initialCandidates)
  if (initialCandidateAgent !== undefined) chat.candidateAgent = structuredClone(initialCandidateAgent)
  const card = cardData || { id: 'card-1', name: '阿芙拉', description: '银发佣兵', tags: [] }
  let modelCalls = 0
  const modelRequests = []
  function remember(options) {
    modelRequests.push({
      preparedWorldbook: options.preparedWorldbook,
      system: options.system,
      backgroundContext: options.backgroundContext,
      systemPromptText: options.systemPromptText,
      postHistoryText: options.postHistoryText,
      turnContext: options.turnContext,
      messages: structuredClone(options.messages),
      requestText: backgroundTaskPrompt({ input: options }),
      tools: structuredClone(options.tools || []),
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      persistent: options.persistent,
      persistentSessionId: options.persistentSessionId,
      rewindTo: Number.isSafeInteger(options.rewindTo) ? options.rewindTo : null,
      webSearchEnabled: options.webSearchEnabled === true
    })
  }
  async function nextOutput(options) {
    remember(options)
    const call = ++modelCalls
    const output = outputs[Math.min(call - 1, outputs.length - 1)]
    const text = typeof output === 'function' ? await output(options) : output
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed.choices)) {
        await options.onToolCall({
          name: 'candidate_submit_choices',
          arguments: {
            actions: parsed.choices.filter(item => item && item.type === 'action').map(item => item.text),
            scene: parsed.choices.find(item => item && item.type === 'scene')?.text || ''
          }
        })
      }
    } catch (_error) {}
    return { text, traceSessionId: options.persistentSessionId || 'candidate-trace-' + call }
  }
  const store = {
    async chatForSession() { return structuredClone(chat) },
    async readChat() { return structuredClone(chat) },
    async readCard(_path, snapshot) { assert.equal(snapshot.id, chat.id, 'candidate preparation reuses the current chat resource snapshot'); return structuredClone(card) },
    async readScript() { return hasBinding ? structuredClone(activeScript) : undefined },
    async writeChat(next) {
      if (typeof writeChatHook === 'function') await writeChatHook(next, chat)
      chat = structuredClone(next)
    },
    async updateChat(_id, update) {
      const next = await update(structuredClone(chat))
      if (next !== undefined) {
        if (typeof writeChatHook === 'function') await writeChatHook(next, chat)
        chat = structuredClone(next)
      }
      return structuredClone(chat)
    }
  }
  const model = {
    selection(selectedChat) { return modelSelection ? modelSelection(selectedChat) : { provider: 'test', model: 'scripted' } },
    async runCandidate(options) { return await nextOutput(options) }
  }
  const plannerCalls = []
  const warnings = []
  const contextPlanner = createContextPlanner({ prompt, guideSections })
  const planner = {
    async plan(input) {
      plannerCalls.push(input)
      await planHook?.()
      return contextPlanner.plan(input)
    }
  }
  const timeline = createStoryTimeline({ id: (prefix) => prefix + '-' + Math.random().toString(36).slice(2), now: () => 123456 })
  const coordinator = createBackgroundTaskCoordinator({store,timeline})
  const tasks = taskProjection ? {...coordinator, async begin(...args) {
    const task = await coordinator.begin(...args)
    return {...task,chat:{...task.chat,messages:[],macroState:{userName:'你'}}}
  }} : coordinator
  const activation = allowLateBinding ? createBoundScriptActivation({ readHeader: store.chatForSession,
    updateHeader: (id, _fields, mutate) => store.updateChat(id, mutate), readScript: store.readScript,
    readCard: current => store.readCard(current.cardPath, current), readSettings: async () => ({}),
    scripts: continuity, isBusy: () => false }) : null
  const candidates = createCandidateGenerator({
    store, model, planner, prompt, scripts: continuity, worldBookContext, tasks, expandedCandidates, sessionFor,
    followScriptBinding: activation?.followForCandidates,
    async stableWorldBookContext(currentChat, currentCard) {
      assert.equal(currentChat.id, chat.id)
      assert.equal(currentCard.name, card.name)
      return '常驻世界设定'
    },
    timeline,
    waitUntilSettled: waitUntilSettled || (async () => {}), sleep: async () => {}, now: () => 123456,
    logger: { error() {}, warn(message) { warnings.push(String(message)) } }
  })
  return {
    candidates, tasks, continuity, plannerCalls, modelRequests, warnings, modelCalls: () => modelCalls,
    chat: () => structuredClone(chat),
    bindScript() { hasBinding = true },
    unbindScript() { hasBinding = false },
    setMessages(next) {
      chat.messages = structuredClone(next)
      if (chat.timeline) chat.timeline.revision++
    },
    mutateChat(change) { change(chat) }
  }
}

test('generating candidates after binding a script switches the same conversation to script mode', async () => {
  const run = harness({ allowLateBinding: true, outputs: [JSON.stringify({ choices: storyChoices })] })
  const target = { sessionId: 'session-1', messageId: 'reply-1' }
  const before = run.chat().messages
  const free = await run.candidates.generate({ ...target, requestId: 'before-binding' })
  assert.equal(free.choices.length, 5)
  assert.deepEqual(run.modelRequests[0].tools.map(tool => tool.name), ['candidate_submit_choices'])

  run.bindScript()
  const bound = await run.candidates.generate({ ...target, requestId: 'after-binding' })
  assert.equal(bound.choices.length, 1)
  assert.equal(run.plannerCalls[1].task, prompt('candidate-script'))
  assert.match(run.modelRequests[1].requestText, /exactly 1 change that follows the script/)
  assert.match(run.modelRequests[1].requestText, /follows naturally from the last passage and steers toward the script's next events/)
  assert.match(run.plannerCalls[1].scriptWindow.chunks[0].text, /旅店相遇/)
  assert.deepEqual(run.modelRequests[1].tools.map(tool => tool.name), ['tavern_read_script', 'tavern_point_script', 'candidate_submit_choices'])
  assert.deepEqual(Object.keys(run.modelRequests[1].tools[0].parameters.properties), ['position'])
  assert.match(run.modelRequests[1].requestText, /^<script_reference>\n共 \d+ 段\n第 1 段\n旅店相遇。[\s\S]*?\n<\/script_reference>/)
  assert.doesNotMatch(run.modelRequests[1].requestText, /revision|latest story turn|<script_window>|chunk-00001|character-design/)
  assert.equal(run.chat().mode, 'script')
  assert.deepEqual(run.chat().messages, before)
  assert.ok(run.chat().candidates.script)

  const state = run.chat().scriptState
  run.unbindScript()
  const unbound = await run.candidates.generate({ ...target, requestId: 'after-unbinding' })
  assert.equal(unbound.choices.length, 5)
  assert.equal(run.chat().mode, 'story')
  assert.deepEqual(run.chat().scriptState, state)
})

test('generating candidates keeps an explicit free story opening after binding', async () => {
  const run = harness({ allowLateBinding: true, outputs: [JSON.stringify({ choices: storyChoices })] })
  run.mutateChat(chat => { chat.scriptOptOut = true })
  run.bindScript()
  const result = await run.candidates.generate({ sessionId: 'session-1', messageId: 'reply-1', requestId: 'stay-story' })
  assert.equal(result.choices.length, 5)
  assert.equal(run.chat().mode, 'story')
})

test('剧本定位随有效候选一起生效，按段号查阅不会覆盖定位', async () => {
  const run = harness({ mode: 'script', outputs: [async options => {
    const read = args => options.onToolCall({ name: 'tavern_read_script', arguments: args })
    const point = position => options.onToolCall({ name: 'tavern_point_script', arguments: { position } })
    assert.equal(await read({ position: 1 }), '第 1 段\n旅店相遇。')
    assert.equal(await read({ position: 3 }), '第 3 段\n钟楼对峙。')
    assert.equal(await point(1), '请选择第 2 至 3 段。')
    assert.equal(await point(3), '候选提交后从第 3 段续写。')
    assert.equal(await point(4), '请选择第 2 至 3 段。')
    assert.equal(await read({ position: 2 }), '第 2 段\n雨夜追踪。')
    await assert.rejects(read({ query: '第 3 段' }), /请用 position/)
    assert.equal(await read({ position: 4 }), '剧本到这里结束。')
    assert.equal(run.chat().scriptState.cursor, 0)
    return JSON.stringify({ choices: storyChoices })
  }, JSON.stringify({ choices: storyChoices })] })
  run.mutateChat(chat => { chat.scriptState.lastReference = { chunkId: 'chunk-00001', order: 0 } })
  let started
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'script-choice', onStarted(value) { started = value } })
  assert.equal(run.chat().scriptState.cursor, 2)
  assert.equal(run.chat().scriptState.sourceOffset, script().chunks.slice(0, 2).map(chunk => chunk.text).join('').length)
  assert.deepEqual(run.chat().candidates.script, { cursor: 2, ended: false })
  assert.equal(run.chat().timeline.revision, started.basedOn.revision + 1)

  const located = run.chat()
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'script-choice' })
  assert.deepEqual(run.chat().scriptState, located.scriptState)
  assert.equal(run.chat().timeline.revision, located.timeline.revision)
})

test('无论是否查阅，只为本轮仍停在正文用过的位置补推一块', async () => {
  for (const [initialScriptCursor, previous, readPosition, positionEvent, want] of [
    [0, 0, undefined, null, 1], [0, 0, 1, null, 1], [0, 0, 3, null, 1], [1, 1, 1, null, 2],
    [1, 0, undefined, null, 1], [1, 0, 1, null, 1], [1, 0, 3, null, 1],
    [0, 0, 1, { kind: 'manual-focus', cursor: 1 }, 0],
    [0, 0, 1, { kind: 'set-chunk-size', chunkSize: 600 }, 0], [2, 2, 3, null, 3]
  ]) {
    const run = harness({ mode: 'script', initialScriptCursor, outputs: [async options => {
      if (readPosition !== undefined) await options.onToolCall({ name: 'tavern_read_script', arguments: { position: readPosition } })
      return JSON.stringify({ choices: storyChoices })
    }] })
    run.mutateChat(chat => {
      chat.scriptState.lastReference = { chunkId: script().chunks[previous].id, order: previous }
      if (positionEvent) chat.scriptState = run.continuity.transition({ script: script(), state: chat.scriptState, event: positionEvent }).state
    })
    let started
    await run.candidates.generate({ sessionId: 'session-1', messageId: 'script-choice', onStarted(value) { started = value } })
    assert.equal(run.plannerCalls[0].scriptWindow.cursor, want)
    assert.equal(run.chat().scriptState.cursor, want)
    assert.deepEqual(run.chat().candidates.script, { cursor: want, ended: want === 3 })
    assert.equal(run.chat().timeline.revision, started.basedOn.revision + Number(want !== initialScriptCursor))
  }
})

test('候选生成期间游标变化时保留新位置并拒绝旧定位', async () => {
  const run = harness({ mode: 'script', outputs: [async options => {
    await options.onToolCall({ name: 'tavern_point_script', arguments: { position: 3 } })
    run.mutateChat(chat => {
      chat.scriptState = run.continuity.transition({ script: script(), state: chat.scriptState, event: { kind: 'manual-focus', cursor: 2 } }).state
    })
    return JSON.stringify({ choices: storyChoices })
  }] })
  await assert.rejects(run.candidates.generate({ sessionId: 'session-1', messageId: 'script-choice' }), /剧本游标已变化/)
  assert.equal(run.chat().scriptState.cursor, 1)
  assert.equal(run.chat().candidates ?? null, null)
})

test('切换剧情分支后拒绝上一分支的剧本候选', async () => {
  const run = harness({ mode: 'script', outputs: [async () => {
    run.mutateChat(chat => { chat.timeline.branchId = 'replacement-branch' })
    return JSON.stringify({ choices: storyChoices })
  }] })
  await assert.rejects(run.candidates.generate({ sessionId: 'session-1', messageId: 'script-choice' }), /剧情状态已变化/)
  assert.equal(run.chat().candidates ?? null, null)
})

test('正文替换期间，即使宿主仍使用原消息 ID，也不补回旧候选', async () => {
  const run = harness({ initialCandidates: { messageId: 'old', choices: [{ type: 'action', text: '上一轮候选' }] } })
  const request = { sessionId: 'session-1', messageId: 'old', latest: true }
  assert.equal((await run.candidates.find(request)).messageId, 'old')
  run.mutateChat(chat => { chat.regenInProgress = true })
  assert.equal(await run.candidates.find(request), null)
  assert.equal(await run.candidates.find({ ...request, messageId: '' }), null)
  run.mutateChat(chat => { chat.regenInProgress = false; chat.candidates = null })
  assert.equal(await run.candidates.find(request), null)
})

test('regenerating choices replaces only candidates, preserving body, MVU and stage bytes', async () => {
  const run = harness({ outputs: [JSON.stringify({ choices: storyChoices })], initialCandidates: { messageId: 'message-1', choices: [{ type: 'action', text: 'old choice' }] } })
  run.mutateChat(chat => {
    chat.messages = [{ role: 'assistant', turn: 1, text: '正文\r\n  保留空格。', mvu: { status: 'completed', effect: { score: 7 } }, stageDirectionAssetPacks: { background: 'room', music: 'rain' }, stagePlaybackV1: { turn: 1, segments: [] } }]
    chat.macroState.local = { score: 7 }
  })
  const before = run.chat()
  const result = await run.candidates.generate({ sessionId: 'session-1', messageId: 'message-1', guidance: '新的行动方向', requestId: 'regenerate-choices' })
  const after = run.chat()
  assert.deepEqual(after.candidates.choices, storyChoices)
  assert.equal(JSON.stringify(after.messages), JSON.stringify(before.messages))
  assert.equal(JSON.stringify(after.macroState), JSON.stringify(before.macroState))
  assert.equal(after.settleStatus, before.settleStatus)
  assert.equal(after.scriptState, before.scriptState)
  assert.equal(result.messageId, 'message-1')
  assert.match(run.modelRequests[0].requestText, /<regeneration_guidance>\n新的行动方向\n<\/regeneration_guidance>/)
  assert.equal(run.modelCalls(), 1)
})

test('初次与重复候选请求使用当时生效的 Guide；重生成意见只用来引导这一组候选', async () => {
  let directorGuide = '让访客在开门前先敲三次'
  const run = harness({
    outputs: [JSON.stringify({ choices: storyChoices })],
    messages: [{ role: 'assistant', turn: 2, text: '午夜，旅人在钟楼里听见风声。' }],
    guideSections: async sessionId => {
      assert.equal(sessionId, 'session-1')
      return directorGuide ? [{ text: directorGuide }] : []
    }
  })
  run.mutateChat(chat => { chat.guides = [{ text: '对白克制，尽量留白' }]; chat.posture = '门仍关着' })
  const target = { sessionId: 'session-1', messageId: 'current-prose' }
  await run.candidates.generate({ ...target, requestId: 'first' })
  directorGuide = '让访客先留下一封信'
  run.mutateChat(chat => { chat.guides = [{ text: '缩短对白，加快节奏' }] })
  await run.candidates.generate({ ...target, requestId: 'second', guidance: '弟弟已进来，把他安排成揭示线索的角色' })
  directorGuide = ''
  run.mutateChat(chat => { chat.guides = [] })
  await run.candidates.generate({ ...target, requestId: 'third' })

  const [initial, regenerated, cleared] = run.modelRequests.map(request => request.requestText)
  assert.match(initial, /<candidate_directions>[\s\S]*对白克制，尽量留白[\s\S]*让访客在开门前先敲三次/)
  assert.match(regenerated, /<candidate_directions>[\s\S]*缩短对白，加快节奏[\s\S]*让访客先留下一封信[\s\S]*<regeneration_guidance>\n弟弟已进来/)
  assert.match(regenerated, /Offer requested future events as next steps from the current scene/)
  assert.doesNotMatch(regenerated, /对白克制|先敲三次/)
  assert.doesNotMatch(regenerated, /门仍关着/, '暂停姿势总结后，重生成候选应忽略存档中的旧姿势')
  assert.match(regenerated, /<recent_task>\nTask type: choice generation\n\[Story\]\n午夜，旅人在钟楼里听见风声。\n<\/recent_task>/)
  assert.match(cleared, /Use only this request's Guide and regeneration guidance/)
  assert.doesNotMatch(cleared, /There is no active Guide|regeneration_guidance|弟弟已进来|让访客|缩短对白/)
  assert.deepEqual(run.chat().messages, [{ role: 'assistant', turn: 2, text: '午夜，旅人在钟楼里听见风声。' }])
})

test('自由故事只保存完整的 4 action + 1 scene', async () => {
  const run = harness({ outputs: [async function (options) {
    await options.onToolCall({
      name: 'candidate_submit_choices',
      arguments: { actions: storyChoices.slice(0, 4).map(item => item.text), scene: storyChoices[4].text }
    })
    return '<|DSML|tool_calls>不应被当作候选结果的普通文字'
  }] })
  let started = null

  const result = await run.candidates.generate({ sessionId: 'session-1', messageId: 'message-1', guidance: '多写动作', onStarted(operation) { started = operation } })
  assert.match(started.operationId, /^operation-/)
  assert.equal(started.basedOn.revision, 0)
  assert.deepEqual(result.basedOn, started.basedOn, 'durable task result must already match the committed candidate record')
  assert.equal(run.modelCalls(), 1)
  assert.equal(result.choices.length, 5)
  assert.equal(result.choices.filter((item) => item.type === 'action').length, 4)
  assert.equal(result.choices.filter((item) => item.type === 'scene').length, 1)
  assert.equal(result.traceSessionId, 'candidate-trace-1')
  assert.equal(result.traceMode, 'continuable')
  assert.equal(run.modelRequests[0].persistent, true)
  assert.equal(run.modelRequests[0].maxTokens, undefined)
  assert.equal(run.plannerCalls[0].purpose, 'candidate')
  assert.match(run.plannerCalls[0].task, /exactly five/)
  const schema = run.modelRequests[0].tools.find(tool => tool.name === 'candidate_submit_choices').parameters
  assert.deepEqual(Object.keys(schema.properties), ['actions', 'scene'])
  assert.equal(schema.properties.actions.minItems, 4)
  assert.equal(schema.properties.actions.maxItems, 4)

  const saved = await run.candidates.find({ sessionId: 'session-1', messageId: 'message-1' })
  assert.deepEqual(saved, result)
  assert.equal(await run.candidates.find({ sessionId: 'session-1', messageId: 'old-message' }), null)  // Choices change no story: work fenced on the revision (this turn's stage director) stays valid.
  assert.equal(run.chat().timeline.revision, started.basedOn.revision)
})

test('单次输出无效时不覆盖旧候选，也不改变剧本游标', async () => {
  const invalid = '{"choices":[{"type":"unknown","text":"有文本但类型无效"}]}'
  const oldCandidates = { messageId: 'old', choices: [{ type: 'action', text: '保留这一份旧的有效候选内容' }], generatedAt: 1 }
  const run = harness({ mode: 'script', outputs: [async options => {
    await options.onToolCall({ name: 'tavern_point_script', arguments: { position: 3 } })
    return invalid
  }], initialCandidates: oldCandidates })

  await assert.rejects(() => run.candidates.generate({ sessionId: 'session-1', messageId: 'message-3' }), /有效候选项/)
  assert.equal(run.modelCalls(), 1)
  const after = run.chat()
  assert.deepEqual(after.candidates, oldCandidates)
  assert.equal(run.continuity.inspect({ script: script(), state: after.scriptState, request: { kind: 'progress' } }).cursor, 0)
})

test('a synced background session still receives the latest story, renamed player and bedtime after twenty turns', async () => {
  const messages = Array.from({length:20}, (_, i) => ({role:'assistant',turn:i + 1,text:i === 19 ? '阿舟在午夜向大肥鱼道晚安，她已经在卧室睡着。' : '阿舟继续处理当天的事情，第' + (i + 1) + '轮。'}))
  const run = harness({messages, taskProjection:true, macroState:{userName:'阿舟'}, outputs:[JSON.stringify({choices:storyChoices})]})
  await run.candidates.generate({sessionId:'session-1',messageId:'turn20'})
  // The second task shares both the persistent participant and its synced revision.
  await run.candidates.generate({sessionId:'session-1',messageId:'turn20-again'})
  const request = run.modelRequests[1]
  assert.equal(request.persistentSessionId, 'candidate-trace-1')
  const bodies = request.messages.filter(message => message.role === 'assistant')
  assert.equal(bodies.length, 3)
  assert.equal(bodies.at(-1).content[0].text, messages.at(-1).text)
  assert.match(request.requestText, /latest story turn 20/)
  assert.match(request.requestText, /Player.s name in this session: 阿舟/)
  assert.doesNotMatch(request.requestText, /Choice point: story revision|For this request, submit only/)
  const taskText = request.requestText
  console.log('B3 candidate prompt bytes', JSON.stringify({before:{recentBodyBytes:2,taskBytes:Buffer.byteLength(taskText.split('\n\n【候选时间点】')[0])},after:{recentBodyBytes:Buffer.byteLength(JSON.stringify(bodies)),taskBytes:Buffer.byteLength(taskText)},toolSchemaBytes:Buffer.byteLength(JSON.stringify(request.tools))}))
})

test('first candidate interrupted before a result keeps its bound session for retry', async () => {
  const run = harness({ outputs: [async input => {
    await input.onPersistentSessionReady('background-bound-before-result');
    throw new Error('interrupted');
  }, JSON.stringify({ choices: storyChoices })] });
  await assert.rejects(run.candidates.generate({ sessionId: 'session-1', messageId: 'first' }));
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'first' });
  assert.equal(run.modelRequests[1].persistentSessionId, 'background-bound-before-result');
});

test('choices after unseen turns still carry the recent story and the player name', async () => {
  const opening = [{ role: 'assistant', turn: 1, text: '你在旅店醒来，阿芙拉坐在床边。' }]
  const run = harness({ messages: opening, macroState: { userName: '阿舟', local: {}, global: {} }, outputs: [JSON.stringify({ choices: storyChoices })] })
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn1' })
  const later = [...opening]
  for (let turn = 2; turn <= 20; turn++) later.push({ role: 'user', text: '继续' }, { role: 'assistant', turn,
    text: turn === 19 ? '旅店老板改口叫你阿舟，你们离开旅店前往钟楼。' : turn === 20 ? '午夜，阿舟向阿芙拉道晚安，她已经在卧室睡着。' : '第' + turn + '轮：调查继续。' })
  run.setMessages(later)
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn20' })
  const request = run.modelRequests[1]
  assert.equal(request.persistentSessionId, 'candidate-trace-1', 'second request resumes the persistent background session')
  const bodies = request.messages.filter(message => message.role === 'assistant').map(message => message.content[0].text)
  const task = request.requestText
  assert.equal(bodies.length, 3, 'the three newest story turns reach the background agent')
  assert.ok(bodies.some(text => text.includes('钟楼')))
  assert.match(task, /latest story turn 20/)
  assert.match(task, /Player.s name in this session: 阿舟/)
})

test('a synced background session still receives the latest story, renamed player and bedtime after twenty turns', async () => {
  const messages = Array.from({ length: 20 }, (_, i) => ({ role: 'assistant', turn: i + 1, text: i === 19 ? '阿舟在午夜向阿芙拉道晚安，她已经在卧室睡着。' : '阿舟继续处理当天的事情，第' + (i + 1) + '轮。' }))
  const run = harness({ messages, macroState: { userName: '阿舟', local: {}, global: {} }, outputs: [JSON.stringify({ choices: storyChoices })] })
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn20' })
  // The second task shares both the persistent participant and its synced revision.
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn20-again' })
  const request = run.modelRequests[1]
  assert.equal(request.persistentSessionId, 'candidate-trace-1')
  const bodies = request.messages.filter(message => message.role === 'assistant')
  assert.equal(bodies.length, 3)
  assert.equal(bodies.at(-1).content[0].text, messages.at(-1).text)
  assert.match(request.requestText, /latest story turn 20/)
  assert.match(request.requestText, /Player.s name in this session: 阿舟/)
})

test('前台生成候选项：提示词门控与正文尾部 <story_choices> 提取、宏替换与剥离', () => {
  assert.equal(foregroundCandidatePrompt({ mode: 'story', backgroundTasks: { foregroundCandidates: false } }), '')
  assert.equal(foregroundCandidatePrompt({ mode: 'script', backgroundTasks: { foregroundCandidates: true } }), '')
  const foreground = { mode: 'story', backgroundTasks: { foregroundCandidates: true } }
  assert.match(foregroundCandidatePrompt(foreground), /"actions":\["\.\.\.","\.\.\.","\.\.\.","\.\.\."\],"scene"/)
  assert.doesNotMatch(foregroundCandidatePrompt(foreground), /"actors"|"featured"/)
  assert.match(foregroundCandidatePrompt(foreground, true), /"actors".*"featured"/)

  const raw = [
    '雨夜的钟声回荡在走廊尽头。',
    '<story_choices>',
    JSON.stringify({
      actions: [
        '{{user}}顺势走近{{char}}，压低声音追问真相',
        '突然转变态度，夺过{{char}}手中的提灯掌控主动',
        '停下脚步盯着{{char}}的眼睛，用沉默与反问试探反应',
        '伸手触碰{{char}}微凉的指尖并检查桌上的旧信封'
      ],
      scene: '推开暗门转移到钟楼顶层的密室'
    }),
    '</story_choices>'
  ].join('\n')
  const extracted = extractForegroundStoryChoices(raw, {
    card: { name: '阿芙拉' },
    chat: { macroState: { userName: '旅人' } }
  })
  assert.equal(extracted.hadTag, true)
  assert.equal(extracted.proseText, '雨夜的钟声回荡在走廊尽头。')
  assert.equal(extracted.choices.length, 5)
  assert.equal(extracted.choices[0].type, 'action')
  assert.equal(extracted.choices[0].text, '旅人顺势走近阿芙拉，压低声音追问真相')
  assert.equal(extracted.choices[4].type, 'scene')
  assert.equal(extracted.choices[4].text, '推开暗门转移到钟楼顶层的密室')

  // 截断或无效的标签同样从正文中剥离，不污染显示正文
  const truncated = '正文内容。\n<story_choices>\n{"actions":["未写完'
  const broken = extractForegroundStoryChoices(truncated, {})
  assert.equal(broken.hadTag, true)
  assert.equal(broken.proseText, '正文内容。')
  assert.equal(broken.choices, null)

  // 正文里引用 `<story_choices>` 示例时只认末尾真块：切在引用处会把整轮正文切没
  const quoted = [
    '协议要求：正文末尾附上 `<story_choices>{"actions":["..."]}</story_choices>` 再收尾。',
    '<story_body>第一段正文。</story_body>',
    '<story_choices>',
    JSON.stringify({ actions: ['甲甲甲甲行动', '乙乙乙乙行动', '丙丙丙丙行动', '丁丁丁丁行动'], scene: '换场到走廊' }),
    '</story_choices>',
    '</story_after_format>',
    '</story_plot>'
  ].join('\n')
  const quotedOut = extractForegroundStoryChoices(quoted, {})
  assert.equal(quotedOut.hadTag, true)
  assert.match(quotedOut.proseText, /第一段正文/)
  assert.equal(quotedOut.choices.length, 5)

  // 闭合后若只跟卡协议闭合标签或自闭合标签（如 <story_done/>），仍正常提取并剥离
  const selfClosingTail = [
    '<story_body>雨停后的走廊。</story_body>',
    '<story_choices>',
    JSON.stringify({ actions: ['甲甲甲甲行动', '乙乙乙乙行动', '丙丙丙丙行动', '丁丁丁丁行动'], scene: '换场到阳台' }),
    '</story_choices>',
    '</story_body>',
    '<story_after_format>',
    '<story_done/>',
    '</story_after_format>',
    '</story_plot>'
  ].join('\n')
  const selfClosingOut = extractForegroundStoryChoices(selfClosingTail, {})
  assert.equal(selfClosingOut.hadTag, true)
  assert.equal(selfClosingOut.proseText, '<story_body>雨停后的走廊。</story_body>')
  assert.equal(selfClosingOut.choices.length, 5)

  // 只有引用、没有真块：正文原样保留，不按引用处切割
  const onlyQuote = '正文提到 `<story_choices>{"actions":[]}</story_choices>` 这个标签，然后继续写正文。'
  const quoteOut = extractForegroundStoryChoices(onlyQuote, {})
  assert.equal(quoteOut.hadTag, false)
  assert.equal(quoteOut.proseText, onlyQuote)

  // 多角色分组 + 全局事件/场景结构化提取（支持第三人称无“我”场景）
  const structuredRaw = [
    '大厅烛火摇曳。',
    '<story_choices>',
    JSON.stringify({
      actors: [
        { name: '{{char}}', actions: ['{{char}}突然按住剑柄逼近一步', '{{char}}冷笑一声踢翻脚边木椅'] },
        { name: '陆沉', actions: ['陆沉不动声色挡在苏晚身前', '陆沉举起酒杯缓和气氛', '陆沉暗中向门外卫兵打手势'] },
        { name: '苏晚', actions: ['苏晚合上账册反问{{char}}来意', '苏晚借整理披肩退向暗门'] }
      ],
      event: '钟楼方向突然传来急促的警钟声打破对峙',
      scene: '深夜众人散去后转入地下密室议事'
    }),
    '</story_choices>'
  ].join('\n')
  const structured = extractForegroundStoryChoices(structuredRaw, {
    card: { name: '阿芙拉' },
    chat: { macroState: { userName: '陆沉' } }
  })
  assert.equal(structured.proseText, '大厅烛火摇曳。')
  assert.equal(structured.choices.length, 9)
  assert.deepEqual(structured.choices[0], { type: 'action', actor: '阿芙拉', text: '阿芙拉突然按住剑柄逼近一步' })
  assert.deepEqual(structured.choices[2], { type: 'action', actor: '陆沉', text: '陆沉不动声色挡在苏晚身前' })
  assert.deepEqual(structured.choices[7], { type: 'event', text: '钟楼方向突然传来急促的警钟声打破对峙' })
  assert.deepEqual(structured.choices[8], { type: 'scene', text: '深夜众人散去后转入地下密室议事' })
  const compact = extractForegroundStoryChoices(structuredRaw, {
    card: { name: '阿芙拉' }, chat: { macroState: { userName: '陆沉' } }, expanded: false
  })
  assert.deepEqual(compact.choices, [...structured.choices.slice(0, 4).map(({ type, text }) => ({ type, text })), structured.choices[8]])

  // 前台 <story_choices> 附带 AI 融合精选（featured）且总条数超过 16 时完整保留不截断（4 角色各 3 条 + event + scene + 4 featured = 18 条）
  const foregroundFeaturedRaw = [
    '窗外风雪渐急。',
    '<story_choices>',
    JSON.stringify({
      actors: [
        { name: '{{char}}', actions: ['{{char}}起身拨亮桌上的油灯', '{{char}}把茶盏推向{{user}}', '{{char}}走到窗边推开一条缝隙'] },
        { name: '{{user}}', actions: ['{{user}}接过茶盏试探温度', '{{user}}起身检查门闩是否扣紧', '{{user}}压低声音追问昨晚之事'] },
        { name: '掌柜', actions: ['掌柜敲响木门送来炭盆', '掌柜在楼梯口低声催促结账', '掌柜借收拾托盘打量两人'] },
        { name: '伙计', actions: ['伙计拎着热茶壶敲响房门', '伙计低头替炭盆添上新炭', '伙计转身带上门退出走廊'] }
      ],
      event: '楼下大堂忽然传来茶碗摔碎的清脆声响',
      scene: '夜半风雪停歇后众人移步后院马厩',
      featured: [
        { actors: ['{{char}}', '{{user}}'], text: '{{char}}熄灭油灯拉住{{user}}贴墙屏息，两人借门缝窥探楼下动静' },
        { actors: ['{{char}}', '掌柜'], event: true, scene: true, text: '楼下摔杯声乍起时，{{char}}顺势随掌柜借送炭之名转移至后院马厩避开眼线' },
        { actors: ['{{user}}', '突发事件'], text: '{{user}}趁楼下混乱踢翻脚凳制造回响，引开楼梯口的盯梢视线' },
        { actors: ['{{char}}', '伙计'], scene: true, text: '{{char}}借口让伙计添炭带路，一行人趁夜色静静转往后院马厩' }
      ]
    }),
    '</story_choices>'
  ].join('\n')
  const foregroundFeatured = extractForegroundStoryChoices(foregroundFeaturedRaw, {
    card: { name: '阿芙拉' },
    chat: { macroState: { userName: '陆沉' } }
  })
  assert.equal(foregroundFeatured.choices.length, 18)
  assert.deepEqual(foregroundFeatured.choices[14], {
    type: 'featured',
    actors: ['阿芙拉', '陆沉'],
    text: '阿芙拉熄灭油灯拉住陆沉贴墙屏息，两人借门缝窥探楼下动静'
  })
  assert.deepEqual(foregroundFeatured.choices[15], {
    type: 'featured',
    actors: ['阿芙拉', '掌柜'],
    hasEvent: true,
    hasScene: true,
    text: '楼下摔杯声乍起时，阿芙拉顺势随掌柜借送炭之名转移至后院马厩避开眼线'
  })
  assert.deepEqual(foregroundFeatured.choices[16], {
    type: 'featured',
    actors: ['陆沉'],
    hasEvent: true,
    text: '陆沉趁楼下混乱踢翻脚凳制造回响，引开楼梯口的盯梢视线'
  })
  assert.deepEqual(foregroundFeatured.choices[17], {
    type: 'featured',
    actors: ['阿芙拉', '伙计'],
    hasScene: true,
    text: '阿芙拉借口让伙计添炭带路，一行人趁夜色静静转往后院马厩'
  })
})

test('少量候选只有前台旧分组可以提交三条行动和一条场景', async () => {
  const actions = ['追踪足迹', '翻开账册', '询问掌柜']
  const scene = '次日清晨的集市'
  const grouped = { actors: [{ name: '掌柜', actions }], event: '窗外传来敲击声', scene }
  const replies = []
  const run = harness({ outputs: [async options => {
    for (const args of [grouped, { actions, scene }, { actions: [...actions, '检查窗沿'], scene }]) {
      replies.push(JSON.parse(await options.onToolCall({ name: 'candidate_submit_choices', arguments: args })))
    }
    return ''
  }] })
  const reply = await run.candidates.generate({ sessionId: 'session-1', messageId: 'compact-reply' })
  assert.match(replies[0].error, /少量候选请提交 actions/)
  assert.match(replies[1].error, /至少 4 个行动候选/)
  assert.deepEqual(replies[2], { ok: true, accepted: 5 })
  assert.equal(reply.choices.length, 5)

  for (const [args, reason] of [
    [{ actions, scene }, 'insufficient-actions'],
    [{ ...grouped, actors: [{ name: '掌柜', actions: actions.slice(0, 2) }] }, 'insufficient-actions'],
    [{ ...grouped, scene: undefined }, 'missing-scene']
  ]) {
    const warnings = []
    const extracted = extractForegroundStoryChoices('正文。\n<story_choices>' + JSON.stringify(args) + '</story_choices>', {
      expanded: false,
      logger: { warn: message => warnings.push(message) }
    })
    assert.deepEqual(extracted, { proseText: '正文。', choices: null, hadTag: true })
    assert.deepEqual(warnings, [`dsh-tavern: 前台候选项提取失败 (compact, ${reason})`])
  }
})

test('自由故事支持按焦点角色优先的多主体分组 + 全局突发事件与场景切换 + AI 融合精选，并完整持久化', async () => {
  const errors = []
  const run = harness({
    expandedCandidates: chat => chat.candidateTabs,
    outputs: [async function (options) {
      const bad = JSON.parse(await options.onToolCall({
        name: 'candidate_submit_choices',
        arguments: {
          actors: [{ name: '阿芙拉', actions: ['阿芙拉推开拉门看向走廊'] }],
          scene: '清晨集市'
        }
      }))
      errors.push(bad)
      const missingFeatured = JSON.parse(await options.onToolCall({
        name: 'candidate_submit_choices',
        arguments: {
          actors: [
            { name: '{{char}}', actions: ['{{char}}察觉门外气息主动拉开拉门', '{{char}}故意压低嗓音引门外人现身'] },
            { name: '我', actions: ['我推开拉门坦然迈进房间', '我屏住呼吸悄悄退回走廊拐角'] }
          ],
          event: '走廊尽头突然传来巡夜人的脚步声与灯笼光亮',
          scene: '时间来到次日清晨的旅店大堂'
        }
      }))
      errors.push(missingFeatured)
      await options.onToolCall({
        name: 'candidate_submit_choices',
        arguments: {
          actors: [
            { name: '{{char}}', actions: ['{{char}}察觉门外气息主动拉开拉门', '{{char}}故意压低嗓音引门外人现身', '{{char}}吹灭烛火退到屏风后戒备'] },
            { name: '我', actions: ['我推开拉门坦然迈进房间', '我屏住呼吸悄悄退回走廊拐角', '我轻叩门框出声试探{{char}}'] }
          ],
          event: '走廊尽头突然传来巡夜人的脚步声与灯笼光亮',
          scene: '时间来到次日清晨的旅店大堂',
          featured: [
            { actors: ['{{char}}', '我'], text: '{{char}}吹灭烛火压低嗓音时，我趁机轻叩门框与她交换暗号' },
            { actors: ['{{char}}', '突发事件'], scene: true, text: '巡夜人的灯笼光亮扫过走廊瞬间，{{char}}顺势拉我绕道避开视线，转入次日清晨的旅店大堂再议' }
          ]
        }
      })
      return ''
    }, JSON.stringify({ choices: storyChoices })]
  })
  run.mutateChat(chat => { chat.candidateTabs = true })
  const result = await run.candidates.generate({ sessionId: 'session-1', messageId: 'message-actors', guidance: '加强角色互动' })
  assert.equal(errors[0].ok, false)
  assert.equal(errors[0].retryable, true)
  assert.equal(errors[1].ok, false)
  assert.equal(errors[1].retryable, true)
  assert.match(errors[1].error, /featured/)
  assert.equal(result.choices.length, 10)
  assert.deepEqual(result.choices.slice(0, 3).map(c => c.actor), ['阿芙拉', '阿芙拉', '阿芙拉'])
  assert.deepEqual(result.choices.slice(3, 6).map(c => c.actor), ['我', '我', '我'])
  assert.equal(result.choices[6].type, 'event')
  assert.equal(result.choices[7].type, 'scene')
  assert.deepEqual(result.choices[8], {
    type: 'featured',
    actors: ['阿芙拉', '我'],
    text: '阿芙拉吹灭烛火压低嗓音时，我趁机轻叩门框与她交换暗号'
  })
  assert.deepEqual(result.choices[9], {
    type: 'featured',
    actors: ['阿芙拉'],
    hasEvent: true,
    hasScene: true,
    text: '巡夜人的灯笼光亮扫过走廊瞬间，阿芙拉顺势拉我绕道避开视线，转入次日清晨的旅店大堂再议'
  })

  const saved = await run.candidates.find({ sessionId: 'session-1', messageId: 'message-actors' })
  assert.deepEqual(saved, result)
  assert.match(run.plannerCalls[0].task, /`featured`/)
  assert.ok(run.modelRequests[0].tools.find(tool => tool.name === 'candidate_submit_choices').parameters.properties.actors)

  run.mutateChat(chat => { chat.candidateTabs = false })
  const regenerated = await run.candidates.generate({ sessionId: 'session-1', messageId: 'message-actors', requestId: 'compact-request' })
  assert.deepEqual(regenerated.choices, storyChoices)
  assert.match(run.plannerCalls[1].task, /exactly five/)
})

test('自由故事候选带入近期玩家指令，同轮重生成自动附带避重提示并提升发散度，剧本模式不受影响', async () => {
  const messages = [
    { role: 'user', text: '第 1 轮很早之前的指令' },
    { role: 'assistant', turn: 1, text: '第 1 轮正文。' },
    { role: 'user', text: '约她去镇上的旧书店逛逛' },
    { role: 'assistant', turn: 2, text: '你们走进弥漫纸墨味的书店。' },
    { role: 'user', text: '帮她挑一本她一直想找的诗集' },
    { role: 'assistant', turn: 3, text: '她接过诗集微微一怔，抬头看向你。' },
    { role: 'user', text: '顺势提议去街角咖啡馆坐一会儿' },
    { role: 'assistant', turn: 4, text: '窗外飘起细雨，屋檐下安静下来。' }
  ]
  const run = harness({ messages, outputs: [JSON.stringify({ choices: storyChoices })] })

  // 首次生成：包含最近 3 轮正文及对应玩家指令（不含更早的第 1 轮），temperature 保持 0.8，不含避重提示
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn-4', requestId: 'first-turn-4' })
  const first = run.modelRequests[0]
  assert.equal(first.temperature, 0.8)
  assert.deepEqual(first.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant'])
  assert.match(first.requestText, /\[User\]\n约她去镇上的旧书店逛逛/)
  assert.match(first.requestText, /\[User\]\n顺势提议去街角咖啡馆坐一会儿/)
  assert.doesNotMatch(first.requestText, /第 1 轮很早之前的指令/)
  assert.doesNotMatch(first.requestText, /earlier rejected directions/)

  // 同轮重生成：附带上一批旧候选避重提示，temperature 提升到 0.95，且不污染 regeneration_guidance
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn-4', requestId: 'retry-turn-4' })
  const retry = run.modelRequests[1]
  assert.equal(retry.temperature, 0.95)
  assert.match(retry.requestText, /earlier rejected directions/)
  assert.match(retry.requestText, /走到窗边仔细观察街上的动静/)
  assert.doesNotMatch(retry.requestText, /<regeneration_guidance>/)

  // 进入新一轮（新 messageId）：不再带旧轮避重提示，temperature 恢复 0.8
  await run.candidates.generate({ sessionId: 'session-1', messageId: 'turn-5', requestId: 'first-turn-5' })
  const nextTurn = run.modelRequests[2]
  assert.equal(nextTurn.temperature, 0.8)
  assert.doesNotMatch(nextTurn.requestText, /earlier rejected directions/)

  // 剧本模式：保持只带最近正文、不混入 user 指令、不提高 temperature
  const scriptRun = harness({ mode: 'script', messages, outputs: [JSON.stringify({ choices: storyChoices })],
    initialCandidates: { messageId: 'turn-4', choices: storyChoices } })
  await scriptRun.candidates.generate({ sessionId: 'session-1', messageId: 'turn-4', requestId: 'script-turn-4' })
  const scriptReq = scriptRun.modelRequests[0]
  assert.equal(scriptReq.temperature, 0.8)
  assert.ok(scriptReq.messages.every(m => m.role === 'assistant'))
  assert.doesNotMatch(scriptReq.requestText, /earlier rejected directions/)

  // 提示词保持题材中性、不强加冲突
  assert.match(prompt('candidate-story'), /never force artificial conflict/i)
  assert.match(prompt('candidate-story-compact'), /never force artificial conflict/i)
  const fg = { mode: 'story', backgroundTasks: { foregroundCandidates: true } }
  assert.match(foregroundCandidatePrompt(fg, false), /without forcing artificial conflict/i)
  assert.match(foregroundCandidatePrompt(fg, true), /never force artificial conflict/i)
})

test('candidate waits for active plugin-task instead of failing fast, reads fresh state, and queues on late plugin-task', async () => {
  let activePluginRun = null
  let latePluginRun = null
  let waitCalls = 0
  let plannedPlayerName = ''
  const run = harness({
    outputs: [JSON.stringify({ choices: storyChoices })],
    waitUntilSettled: async () => {
      waitCalls++
      // Simulate settlement pipeline after-stage plugin-task completing and updating chat state
      if (activePluginRun) {
        run.mutateChat(current => { current.macroState = { ...(current.macroState || {}), userName: '新名字644' } })
        await activePluginRun.commit({ stateChanged: false })
        activePluginRun = null
      }
    },
    planHook: async () => {
      plannedPlayerName = run.plannerCalls.at(-1)?.chat?.macroState?.userName || ''
      // Simulate another plugin-task starting right before tasks.begin(..., { queue: true })
      latePluginRun = await run.tasks.begin(run.chat(), 'plugin-task', { queue: true })
      setTimeout(() => { void latePluginRun.commit({ stateChanged: false }) }, 30)
    }
  })

  // Start an after-stage plugin-task before candidate prepare runs
  activePluginRun = await run.tasks.begin(run.chat(), 'plugin-task', { queue: true })
  assert.equal(run.tasks.activity(run.chat()).role, 'plugin-task')

  const result = await run.candidates.generate({ sessionId: 'session-1', messageId: 'reply-1', requestId: 'auto-choices-plugin-wait' })
  assert.equal(waitCalls, 1, 'should reach waitUntilSettled instead of failing fast on plugin-task')
  assert.equal(plannedPlayerName, '新名字644', 'planner should read chat state committed after plugin-task finished')
  assert.equal(result.choices.length, 5)
})

test('concurrent candidate request with a different requestId still fails fast while a candidate is running', async () => {
  const run = harness({ outputs: [JSON.stringify({ choices: storyChoices })] })
  const running = await run.tasks.begin(run.chat(), 'candidate', { requestId: 'cand-1' })
  try {
    await assert.rejects(
      () => run.candidates.prepare({ sessionId: 'session-1', messageId: 'reply-1', requestId: 'cand-2' }),
      /后台 Agent 正在执行 candidate/
    )
  } finally {
    await running.commit({ stateChanged: false })
  }
})

test('chatBackedPlay 重生成后，find 通过 regeneratedDshTurns 兼容旧 tavern-regen ID 且不误匹配真实旧楼层', async () => {
  const session = {
    events: [
      { seq: 1, type: 'assistant/message', data: { turn: 109, step: 1, message: { id: 'old-turn-109', role: 'assistant', content: [{ type: 'text', text: '旧正文' }] } } },
      { seq: 2, type: 'assistant/message', data: { turn: 124, step: 1, message: { id: 'tavern-tool-reply:turn-124', role: 'assistant', content: [{ type: 'text', text: '新正文' }] } } }
    ]
  }
  const run = harness({
    sessionFor: () => session,
    initialCandidates: {
      messageId: 'tavern-regen:legacy-op',
      operationId: 'body-op-109',
      choices: storyChoices
    }
  })
  run.mutateChat(chat => {
    chat.regeneratedDshTurns = { '109': 124 }
    chat.timeline = {
      schemaVersion: 1, branchId: 'main', revision: 12,
      operations: { 'body-op-109': { id: 'body-op-109', kind: 'body', turn: 109, status: 'committed' } }
    }
  })

  // 遗留的 tavern-regen:* 不在 sessionEvents 中，按 regeneratedDshTurns[109] === 124 匹配到新回复
  const matched = await run.candidates.find({ sessionId: 'session-1', messageId: 'tavern-tool-reply:turn-124', latest: true })
  assert.equal(matched?.choices?.length, 5)
  // 若候选属于真实存在于 sessionEvents 的旧楼层消息，则不得误匹配到重生成后的新轮次
  run.mutateChat(chat => { chat.candidates.messageId = 'old-turn-109' })
  assert.equal(await run.candidates.find({ sessionId: 'session-1', messageId: 'tavern-tool-reply:turn-124', latest: true }), null)
})
