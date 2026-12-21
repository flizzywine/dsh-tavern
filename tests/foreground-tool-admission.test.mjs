import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { USE_SKILL_TOOL } from '../tavern-plugin/lib/domain/foreground-tools.js'
import { filterPlayMessages, installPlayContextPolicy } from '../tavern-plugin/lib/domain/play-request-policy.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { registerScriptTool } from '../tavern-plugin/lib/tools/script.js'
import { registerSkillTools } from '../tavern-plugin/lib/tools/skills.js'
import { installTavernPlaySkillScope } from '../tavern-plugin/lib/domain/tavern-skill-provider.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'
import { useNativeTools } from '../tavern-plugin/lib/host/tools.js'
import { prompt } from '../tavern-plugin/lib/prompt-catalog.js'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

test('play context keeps story materials and drops unknown host contributions from saved history', () => {
  const message = (role, source, text) => ({ role, source, content: [{ type: 'text', text }] })
  const section = { name: 'tavern:character-card', text: '人物设定' }
  const mixed = message('system', { kind: 'system-prompt', sections: [section, { name: 'future:system', text: '宿主设定' }] }, '人物设定\n\n宿主设定')
  const story = [message('user', { kind: 'user' }, '继续'), message('assistant', { kind: 'model' }, '剧情'),
    message('user', { kind: 'skill-catalog' }, '写作 Skill'), message('user', { kind: 'compact-checkpoint' }, '前情'),
    message('user', { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }, '本轮世界书')]
  const unknown = message('user', { kind: 'plugin:future-host-provider' }, '宿主上下文')
  const writingReceipt = message('user', { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject' }, '【当前状态】\n门已开。')
  const legacyReceipt = message('user', { kind: 'plugin', plugin: 'dsh-tavern-pure-writer', form: 'inject' }, '【世界书】\n城门。')
  const playerText = message('user', { kind: 'user' }, writingReceipt.content[0].text)
  const history = [mixed, unknown, writingReceipt, legacyReceipt, ...story, playerText]
  const system = message('system', { kind: 'system-prompt', sections: [section] }, '人物设定')
  assert.deepEqual(filterPlayMessages(history), [system, ...story, playerText])
  assert.deepEqual(filterPlayMessages(history, undefined, { writingPreparationActive: true }), [system, writingReceipt, legacyReceipt, ...story, playerText])
  assert.match(mixed.content[0].text, /宿主设定/, '保存的原始消息保持完整')
})

test('play context removes unapproved saved Skill calls and their results without changing the session', () => {
  const call = (name, id, skill) => ({ type: 'tool-call', id, name, arguments: JSON.stringify({ name: skill, action: 'load' }) })
  const text = text => ({ type: 'text', text })
  const story = { role: 'user', source: { kind: 'user' }, content: [text('/unexpected')] }
  const manual = { role: 'user', source: { kind: 'skill-invocation', name: 'manual' }, content: [text('经批准的手动写作要求')] }
  const foreignInvocation = { role: 'user', source: { kind: 'skill-invocation', name: 'unexpected' }, content: [text('来自旧存档的宿主指令')] }
  const assistant = { role: 'assistant', source: { kind: 'model', replayState: {} }, content: [text('正文'),
    call('skill', 'foreign', 'unexpected'), call(USE_SKILL_TOOL, 'allowed', 'dialogue')] }
  const result = id => ({ role: 'tool', toolCallId: id, content: [text('内容 ' + id)] })
  const messages = [story, manual, foreignInvocation, assistant, result('foreign'), result('allowed')]
  const skills = [{ name: 'dialogue', modelInvocable: true }, { name: 'manual', userInvocable: true }]
  const projected = filterPlayMessages(messages, undefined, { skills })
  assert.deepEqual(projected, [story, manual, { ...assistant, source: { kind: 'model' }, content: [assistant.content[0], assistant.content[2]] }, result('allowed')])
  assert.equal(assistant.content.length, 3)
})

test('正文请求省略旧规则快照的套话，保留实际规则和同样的玩家原文', () => {
  const text = '按当前视角续写。'
  const legacy = '【正文固定规则】\n以下规则持续有效，替代此前同名规则；直到另行更新。\n' + text
  const saved = { role: 'user', content: [{ type: 'text', text: legacy }],
    source: { kind: 'plugin:dsh-tavern', form: 'writing-rules', trace: { writingRulesSnapshot: { schemaVersion: 1, text, rendered: legacy } } } }
  const player = { ...saved, source: { kind: 'user' } }
  const [projected, retained] = filterPlayMessages([saved, player])
  assert.equal(projected.content[0].text, '【正文固定规则】\n' + text)
  assert.equal(projected.source.trace.writingRulesSnapshot.rendered, projected.content[0].text)
  assert.equal(saved.content[0].text, legacy)
  assert.equal(saved.source.trace.writingRulesSnapshot.rendered, legacy)
  assert.equal(retained, player)
})

test('current and historical script excerpts accompany unrelated tool results', async () => {
  const text = text => ({ type: 'text', text })
  const call = (name, id) => ({ type: 'tool-call', id, name, arguments: '{}' })
  const scriptCall = call('tavern_read_script', 'script')
  const otherCall = call('query_lorebook', 'world')
  const assistant = { role: 'assistant', source: { kind: 'model', replayState: {} },
    content: [{ type: 'reasoning', text: '查看参数'}, scriptCall, otherCall] }
  const legacy = { role: 'user', content: [{ type: 'tool-result', toolCallId: 'script', content: [text(
    '下面是《夜雨》第 2 至第 3 块的原文。全本共 3 块。\n\n第 2 块\n<script_excerpt>\n雨落下来。\n\n她关了窗。\n</script_excerpt>\n\n第 3 块\n<script_excerpt>\n灯亮了。\n</script_excerpt>')]}] }
  const world = { role: 'tool', toolCallId: 'world', content: [text('旅店规矩')] }
  const guide = { name: 'guide', text: '慢些写。' }
  const scriptSection = text => ({ name: 'script', text, source: { stage: 'context-plan', sectionKind: 'script' } })
  const previous = scriptSection('<script_reference>\nScript reference for this turn · chunk 1\n桥头无人。\n</script_reference>')
  const previousRules = scriptSection('<script_story>\nScript mode is on.\n</script_story>')
  const frame = { role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame', sections: [guide, previous, previousRules] },
    content: [text([guide, previous, previousRules].map(section => section.text).join('\n\n'))] }
  const body = { role: 'assistant', content: [text('她放下伞。')] }
  const input = { role: 'user', source: { kind: 'human' }, content: [text('进屋')] }
  const activeCall = { role: 'assistant', content: [call('tavern_read_script', 'active')] }
  const activeResult = { role: 'tool', toolCallId: 'active', content: [text('第 4 段\n门闩响了。')] }
  const planner = createContextPlanner({ prompt })
  const plan = await planner.plan({ purpose: 'body', card: {}, chat: {}, scriptReference: { order: 2, text: '灯亮了。' } })
  const currentSections = plan.sections.filter(section => section.kind === 'script').map(section => scriptSection(section.text))
  const wrapped = '<script_reference>\n第 3 段\n灯亮了。\n</script_reference>'
  assert.match(currentSections[0].text, /Priority: Guide > script > world consistency[^\n]*Let the story follow the script naturally/)
  assert.match(currentSections[0].text, /Before writing, you can call `tavern_read_script` to read ahead/)
  assert.doesNotMatch(currentSections[0].text, /Script mode is on\./)
  assert.equal(currentSections[1].text, wrapped)
  const current = { ...frame, source: { ...frame.source, sections: currentSections }, content: [text(currentSections.map(section => section.text).join('\n\n'))] }
  const history = [frame, assistant, legacy, world, body, input, current, activeCall, activeResult]
  const projected = filterPlayMessages(history)
  const projectedFrame = { ...frame, source: { ...frame.source, sections: [guide, scriptSection('【剧本第 1 段】\n桥头无人。')] },
    content: [text('慢些写。\n\n【剧本第 1 段】\n桥头无人。')] }
  assert.deepEqual(projected, [projectedFrame, { ...assistant, source: { kind: 'model' }, content: [otherCall] }, world,
    { id: 'script:script', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'script-reading' },
      content: [text('【剧本参考】\n第 2 段\n雨落下来。\n\n她关了窗。\n\n第 3 段\n灯亮了。')] }, body, input, current, activeCall, activeResult])
  assert.equal(filterPlayMessages(projected), projected)
  assert.deepEqual(filterPlayMessages([current, input])[0].content, [text(wrapped)])
  assert.equal(assistant.content[1], scriptCall)
})

test('the native writing request keeps live script reads paired and replays only their text next turn', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const requests = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false,
    modelStream: async function * (input) {
      requests.push(input.messages)
      const block = requests.length === 1
        ? { type: 'tool-call', id: 'reading', name: 'tavern_read_script', arguments: '{"position":2}' }
        : { type: 'text', text: '她听见了风。' }
      yield { type: 'block-start', index: 0, blockType: block.type }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } }
    }
  })
  t.after(() => h.dispose())
  await useNativeTools(h.target.agent.ctx)
  const scriptContinuity = createScriptContinuity()
  const script = { title: '夜雨', chunks: [{ id: 'one', order: 0, text: '天已黑。' }, { id: 'two', order: 1, text: '风从门缝漏进来。' }] }
  const state = { mode: 'script', cardPath: 'cards/test.json', scriptState: scriptContinuity.start(script, 0) }
  registerScriptTool({ chatForSession: async () => state, readScript: async () => script, scriptContinuity,
    str: value => String(value ?? ''), tools: h.ctx.tools })
  installPlayContextPolicy(h.ctx, { stateFor: async () => state })
  for (const text of ['等风', '关门']) {
    h.target.agent.followup({ id: crypto.randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
    await h.target.agent.whenIdle()
  }
  assert.equal(requests.length, 3)
  const live = requests[1].find(message => message.role === 'tool')
  assert.equal(live.toolCallId, 'reading')
  assert.deepEqual(live.content, [{ type: 'text', text: '第 2 段\n风从门缝漏进来。' }])
  const next = requests[2]
  assert.ok(!next.some(message => message.role === 'tool' || message.content.some(block => block.type === 'tool-call')))
  assert.equal(next.find(message => message.source?.form === 'script-reading').content[0].text, '【剧本参考】\n第 2 段\n风从门缝漏进来。')
  assert.ok(h.target.session.deriveMessages().some(message => message.role === 'tool' && message.toolCallId === 'reading'))
})

async function assertNativePlaySkillTools(t, mode) {
  const received = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false,
    modelStream: async function * (input) {
      received.push(input)
      if (received.length === 1) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', name: USE_SKILL_TOOL, id: 'load-dialogue', arguments: '{"action":"load","name":"dialogue"}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '正文' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  t.after(() => h.dispose())
  const errors = []
  h.ctx.on('agent/error', payload => errors.push(payload.error?.stack || JSON.stringify(payload)))
  await useNativeTools(h.target.agent.ctx)
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { SkillRegistry } = await import(new URL('../../dsh-skill/lib/index.js', bootUrl))
  const toolSkill = await import(new URL('../../dsh-tool-skill/lib/index.js', bootUrl))
  await h.ctx.plugin(SkillRegistry).await()
  h.ctx.provide('workingDirectory', { ensure: async () => process.cwd(), environment: () => undefined, host: () => undefined })
  const writingSkill = { name: 'dialogue', description: '当前写作 Skill', modelInvocable: true, userInvocable: true,
    agents: ['foreground'], content: 'APPROVED_WRITING_BODY' }
  h.ctx.skills.register({ name: writingSkill.name, description: writingSkill.description, content: writingSkill.content, provider: 'tavern', source: 'runtime' })
  const foreign = 'diagnose-windows-sandbox-acl'
  h.ctx.skills.register({ name: foreign, description: 'Foreign host skill', content: 'UNAPPROVED_HOST_SKILL_BODY', provider: 'dsh-windows-acl', source: 'runtime' })
  t.after(installTavernPlaySkillScope(h.ctx.get('skills'), async scope => scope?.session?.id === h.input.sessionId))
  await h.ctx.plugin(toolSkill).await()
  const lookup = { scope: h.target.agent }
  assert.deepEqual((await h.ctx.skills.list(lookup)).map(skill => skill.name), ['dialogue'])
  assert.equal(await h.ctx.skills.get(foreign, lookup), undefined)
  assert.equal((await h.ctx.skills.get(foreign))?.provider, 'dsh-windows-acl')
  const chat = { mode, messages: [] }
  let approved
  const strategies = createForegroundOrchestrationStrategies({ nativePlay: {
    modeFor: async () => mode, visibleTools: async () => approved,
    resolvePreset: async () => null, controlledToolNames: new Set(['submit_story', 'edit', USE_SKILL_TOOL, 'skill', 'tavern_read_skill_reference']),
    playPluginToolNames: async () => new Set(['declared_play_tool']),
    storyOutputToolCall: async () => true
  } })
  for (const name of ['submit_story', 'edit', 'read', 'future_host_tool', 'declared_play_tool']) h.ctx.tools.register({ name, description: name,
    parameters: { type: 'object', properties: {} }, output: { schema: { type: 'string' }, render: value => value }, execute: async () => 'ok'
  })
  registerSkillTools({ tools: h.ctx.tools, playSkillAvailable: async () => approved.includes(USE_SKILL_TOOL),
    skillEnabledFor: async () => true, skillRoleFor: async () => 'foreground',
    tavernSkills: { read: async name => name === writingSkill.name ? writingSkill : null } })
  h.ctx.systemPrompt.section({ name: 'future:section', order: 0, text: 'FUTURE_HOST_SECTION' })
  h.ctx.systemPrompt.context({ name: 'future:required', order: 0, required: true, text: 'FUTURE_HOST_REQUIRED_CONTEXT' })
  h.ctx.on('agent/pre-step', async (_input, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    // Simulate hosts that skip their catalog publication when native `skill`
    // is hidden. Leave native manual invocations to the real host hook.
    return { ...decision, messages: [...decision.messages.filter(message => message.source?.kind !== 'skill-catalog'), {
      id: crypto.randomUUID(), role: 'user', source: { kind: 'future-host-notice' }, content: [{ type: 'text', text: 'FUTURE_HOST_INJECTED_CONTEXT' }]
    }] }
  }, { prepend: true })
  registerTurnLifecycleHooks({ ctx: h.ctx, foregroundStrategies: strategies,
    backgroundAgentRunner: { owns: () => false }, hookChatForSession: async () => chat,
    turnOrchestrator: { modeFor: async () => mode }, ensureNativeSystemPrefix: async () => {},
    publishResourceWorkspace: async () => null, readChatCard: async () => ({}),
    nativeWorldBookTemplateContext: async () => ({}), runtimePrompt: () => '',
    clearRuntimePresetRequestState() {}, userMessageForTurn: () => null, contentText: () => '', foregroundHandoff: { end() {}, awaitOpening: async () => {} }
  })
  registerModelStreamHooks({ ctx: h.ctx, foregroundStrategies: strategies,
    backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
    requestCoordinates: new Map(), str: value => String(value || ''),
    chatForSession: async () => chat,
    chatHeaderForSession: async () => chat,
    fullTemplateRuntime: { forSession: () => ({ projectRequestProjection: async () => ({}) }) },
    modelRequestLog: { record() { return { id: 'request' } }, complete() {} },
    worldbookRecallLog: { requested() {} },
    playSkillsFor: async () => [writingSkill],
    sessionStore: h.ctx.sessions, agentRegistry: h.ctx.agents
  })
  const savedReceipt = { id: 'old-writing-receipt', role: 'user',
    source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject', trace: { turn: 1 } },
    content: [{ type: 'text', text: '【当前状态】\n5 月 1 日。' }] }
  h.target.session.append('user/message', savedReceipt, { surfaceOp: 'append' })
  for (const names of [['submit_story', USE_SKILL_TOOL], []]) {
    approved = names
    chat.disabledForegroundTools = names.length ? [] : ['declared_play_tool', 'skill']
    const input = names.length ? '继续' : '/' + foreign + ' /dialogue 继续'
    h.target.agent.followup({ id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: input }], source: { kind: 'user' } })
    await h.target.agent.whenIdle()
  }
  assert.deepEqual(errors, [])
  assert.equal(received.length, 3)
  assert.deepEqual(new Set((received[0].tools || []).map(tool => tool.name)), new Set(['submit_story', 'declared_play_tool', USE_SKILL_TOOL]))
  assert.deepEqual(received[2].tools || [], [])
  assert.match(JSON.stringify(received[0].messages), /submit_story/)
  for (const request of received.slice(0, 2)) {
    const catalogs = request.messages.filter(message => message.source?.kind === 'skill-catalog')
    assert.deepEqual(catalogs.map(message => message.source.entries.map(entry => entry.name)), [['dialogue']])
    assert.match(JSON.stringify(catalogs[0]), /Call the `tavern_use_skill` tool/)
  }
  assert.doesNotMatch(JSON.stringify(received[0].messages), /APPROVED_WRITING_BODY/)
  const load = received[1].messages.find(message => message.role === 'tool' && message.toolCallId === 'load-dialogue')
  assert.match(JSON.stringify(load), /APPROVED_WRITING_BODY/)
  const skillEvents = h.target.session.snapshotEvents().filter(event => event.type === 'user/message').map(event => event.data.source)
  assert.ok(skillEvents.every(source => source.kind !== 'skill-catalog'))
  assert.ok(!skillEvents.some(source => source.kind === 'skill-invocation' && source.name === foreign))
  assert.doesNotMatch(JSON.stringify(received[2].messages), /skill-catalog|Call the `skill` tool/)
  assert.match(JSON.stringify(received[2].messages.find(message => message.source?.kind === 'skill-invocation')), /APPROVED_WRITING_BODY/)
  for (const request of received) {
    assert.doesNotMatch(JSON.stringify(request.messages), /old-writing-receipt|5 月 1 日/)
    assert.doesNotMatch(JSON.stringify(request.messages), /FUTURE_HOST/)
    assert.doesNotMatch(JSON.stringify(request.messages.filter(message => message.source?.kind !== 'user')), /diagnose-windows-sandbox-acl|UNAPPROVED_HOST_SKILL_BODY/)
    assert.match(JSON.stringify(request.messages), /继续/)
  }
  assert.ok(h.target.session.deriveMessages().some(message => message.id === savedReceipt.id))
}

for (const mode of ['story', 'script']) {
  test(`${mode} discovers and loads approved Skills without exposing native skill`, { skip: !process.env.DSH_BOOT_MODULE },
    t => assertNativePlaySkillTools(t, mode))
}

test('native candidate requests and their tool logs exclude host Skills and the retired posture call', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const records = []
  const foreign = 'diagnose-windows-sandbox-acl'
  const approved = { name: 'play-support', description: '当前后台 Skill', modelInvocable: true, userInvocable: false }
  const chat = { id: 'chat', sessionId: 'scene-parent', mode: 'story' }
  const context = { scope: 'background', task: 'candidate', parentSessionId: chat.sessionId, turn: 2 }
  const legacy = [
    { role: 'user', source: { kind: 'skill-catalog', entries: [{ name: foreign }, { name: approved.name }] },
      content: [{ type: 'text', text: '<available_skills>旧目录</available_skills>' }] },
    { role: 'user', source: { kind: 'skill-catalog', form: 'catalog', entries: [], update: true },
      content: [{ type: 'text', text: '<system-reminder>The available skill catalog changed.\n<available_skills>\n</available_skills>\nNo skills are currently available through the `skill` tool.</system-reminder>' }] },
    { role: 'user', source: { kind: 'skill-invocation', name: foreign },
      content: [{ type: 'text', text: 'OLD_HOST_SKILL_BODY' }] },
    { role: 'assistant', source: { kind: 'model', provider: 'fixture', model: 'fixture' },
      content: [{ type: 'text', text: '背景记录' }, { type: 'tool-call', id: 'old-pose', name: 'posture_submit', arguments: '{}' }] },
    { role: 'tool', source: { kind: 'tool', callId: 'old-pose' }, toolCallId: 'old-pose',
      content: [{ type: 'text', text: 'OLD_POSTURE_RESULT' }] }
  ].map(message => ({ id: crypto.randomUUID(), ...message }))
  const h = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { setupHost(ctx) {
    ctx.on('agent/pre-step', async (_input, next) => {
      const decision = await next()
      return decision.kind === 'enter' ? { ...decision, messages: [...legacy, ...decision.messages] } : decision
    })
    registerModelStreamHooks({ ctx,
      requestCoordinates: new Map(), str: value => String(value ?? ''),
      chatForSession: async id => id === chat.sessionId ? chat : undefined,
      chatHeaderForSession: async id => id === chat.sessionId ? chat : undefined,
      backgroundAgentRunner: { owns: id => id !== chat.sessionId, requestContext: () => context },
      foregroundStrategies: { projectRequest: () => null, completeRequest() {} },
      fullTemplateRuntime: { forSession: () => ({ projectRequestProjection: async () => ({}) }) },
      playSkillsFor: async (id, _state, role) => { assert.equal(id, chat.sessionId); assert.equal(role, 'background'); return [approved] },
      sessionStore: ctx.sessions, agentRegistry: ctx.agents,
      modelRequestLog: { record(input) { records.push(input.options); return { id: 'request' } }, complete() {} }
    })
  } })
  t.after(() => h.dispose())
  const result = await h.runBackground({ sessionId: chat.sessionId, task: 'candidate', persistent: true,
    selection: { provider: 'scene-fixture', model: 'fixture-text' }, messages: [], tools: [] })
  assert.equal(h.requests.length, 1)
  assert.ok(records.length)
  assert.deepEqual(records.at(-1).tools, h.requests[0].tools)
  assert.ok(!h.requests[0].tools.some(tool => tool.name === 'skill'))
  assert.ok(h.traceEvents(result.traceSessionId).every(event => event.data?.source?.kind !== 'skill-catalog'))
  for (const request of [h.requests[0], records.at(-1)]) {
    assert.doesNotMatch(JSON.stringify(request.messages), /available_skills|play-support/)
  }
  for (const request of [h.requests[0], ...records]) {
    const text = JSON.stringify(request.messages)
    assert.doesNotMatch(text, /diagnose-windows-sandbox-acl|OLD_HOST_SKILL_BODY|posture_submit|OLD_POSTURE_RESULT/)
    assert.match(text, /背景记录/)
  }
})

test('后台插件任务保留有效 Skill 目录，空更新不会写入轨迹', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const entry = { name: 'play-support', description: '后台任务 Skill' }
  const catalog = (entries, text) => ({ id: crypto.randomUUID(), role: 'user',
    source: { kind: 'skill-catalog', form: 'catalog', update: true, entries },
    content: [{ type: 'text', text }] })
  const available = catalog([entry], '<available_skills>\n- `play-support`: 后台任务 Skill\n</available_skills>')
  const empty = catalog([], '<available_skills>\n</available_skills>\nNo skills are currently available through the `skill` tool.')
  const h = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { setupHost(ctx) {
    ctx.on('agent/pre-step', async (_input, next) => {
      const decision = await next()
      return decision.kind === 'enter' ? { ...decision, messages: [...decision.messages, available, empty] } : decision
    })
  } })
  t.after(() => h.dispose())
  await h.runBackground({ sessionId: 'scene-parent', task: 'plugin',
    selection: { provider: 'scene-fixture', model: 'fixture-text' }, messages: [], tools: [] })
  assert.ok(h.requests[0].tools.some(tool => tool.name === 'skill'))
  assert.deepEqual(h.requests[0].messages.filter(message => message.source?.kind === 'skill-catalog'), [available])
})

test('Tavern native executor overrides an inherited program executor only in its own scope', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const received = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, { nativeTools: false,
    modelStream: async function * (input) {
      received.push(input.tools || [])
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '完成' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  t.after(() => h.dispose())
  if (typeof h.ctx.tools.setRoot === 'function') {
    const programTool = {
      name: 'run_code', description: 'Program', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async () => assert.fail('Tavern inherited the program root')
    }
    const programRoot = {
      register: () => () => {},
      include: () => () => {},
      get: name => name === 'run_code' ? programTool : undefined,
      getAll: () => [programTool]
    }
    h.ctx.tools.setRoot(programRoot)
    h.ctx.tools.register({ name: 'submit_story', description: '提交', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: async () => 'ok' })
    await useNativeTools(h.target.agent.ctx)
    h.target.agent.followup({ id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } })
    await h.target.agent.whenIdle()
    assert.equal(received.length, 1)
    assert.deepEqual(received[0].map(tool => tool.name), ['submit_story'])
    if (typeof h.ctx.tools.selectRoot === 'function') {
      assert.equal(h.ctx.tools.selectRoot(), programRoot, 'deployment registry remains unchanged')
    }
    assert.deepEqual(h.ctx.tools.getAll().map(tool => tool.name), ['run_code'], 'deployment root remains unchanged')
    assert.deepEqual(h.ctx.tools.getAll(h.target.agent).map(tool => tool.name), ['submit_story'])
    return
  }
  if (!h.ctx.tools.setExecutor) { t.skip('0.2.1 has no scoped executors'); return }
  const programExecutor = { describe: () => ({ schemas: [{ name: 'run_code', description: 'Program', parameters: { type: 'object', properties: {} } }] }),
    execute: () => assert.fail('Tavern inherited the program executor') }
  h.ctx.tools.setExecutor(programExecutor)
  h.ctx.tools.register({ name: 'submit_story', description: '提交', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, value) => value }, execute: async () => 'ok' })
  await useNativeTools(h.target.agent.ctx)
  h.target.agent.followup({ id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'human' } })
  await h.target.agent.whenIdle()
  assert.equal(received.length, 1)
  assert.deepEqual(received[0].map(tool => tool.name), ['submit_story'])
  assert.equal(h.ctx.tools.selectExecutor(), programExecutor, 'deployment executor remains unchanged')
})
