import { createSettlementItems } from '../tavern-plugin/lib/domain/background-pipeline.js'

import assert from 'node:assert/strict'
import test from 'node:test'

// Match DSH's final complete-section restoration, after middleware runs.
function completeSystem(sections) {
  return sections.filter(s => s.complete).map(s => typeof s.text === 'function' ? s.text() : s.text).join('\n')
}

import { createBackgroundAgentRunner } from '../tavern-plugin/lib/background-agent-runner.js'
import { createBackgroundAgentSessions } from '../tavern-plugin/lib/background-agent-sessions.js'

test('background compaction, pending runs and explicit release share the resident queue', async t => {
  let id = 0
  const calls = []
  const compactStarted = Promise.withResolvers(), compactDone = Promise.withResolvers()
  const running = Promise.withResolvers(), runDone = Promise.withResolvers()
  const runner = createBackgroundAgentSessions({
    id: () => 'resident-' + ++id,
    agents: {
      get: key => key === 'parent' ? { id: 'parent', session: { header: {} } } : undefined,
      async create({ sessionId, meta }) {
        const session = { id: sessionId, header: meta, events: [], append(type, data) { this.events.push({ type, data }) } }
        return { agent: { session }, async dispose() { calls.push('dispose:' + sessionId) } }
      },
      async resume() { assert.fail('explicit release must forget the implicit resident binding') }
    },
    async compactAgent(agent) {
      calls.push('compact:' + agent.session.id)
      compactStarted.resolve()
      await compactDone.promise
    }
  }, {
    setup() {},
    async execute({ traceSessionId }, { turn }) {
      calls.push('run:' + turn)
      if (turn === 2) { running.resolve(); await runDone.promise }
      return { traceSessionId }
    }
  })
  t.after(async () => { compactDone.resolve(); runDone.resolve(); await runner.dispose() })
  const run = turn => runner.run({ sessionId: 'parent', task: 'candidate', persistent: true, turn, selection: {} })
  const first = await run(1)
  const compacting = runner.compact({ sessionId: first.traceSessionId, parentSessionId: 'parent' })
  await compactStarted.promise
  const pending = run(2)
  const releasing = runner.releaseFor('parent')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['run:1', 'compact:resident-1'])
  compactDone.resolve()
  await running.promise
  assert.deepEqual(calls, ['run:1', 'compact:resident-1', 'run:2'])
  runDone.resolve()
  await Promise.all([compacting, pending, releasing])
  assert.deepEqual(calls, ['run:1', 'compact:resident-1', 'run:2', 'dispose:resident-1'])
  assert.equal((await run(3)).traceSessionId, 'resident-2')
})

test('White Glove finishes with an ordinary reply after the last lookup uses the budget', async () => {
  const registered = new Map()
  const session = { id: 'white-glove-budget', events: [], append(type, data) { this.events.push({ type, data }) } }
  let work, lookups = 0, reply
  const runner = createBackgroundAgentRunner({ id: () => session.id, agents: {
    get: () => ({ session: { header: {} } }),
    async create(options) {
      await options.setup({ systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
        tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } } })
      return { agent: { session, followup() { work = (async () => {
        const lookup = registered.get('find_worldbook')
        assert.equal(await lookup.execute({}), '查到了')
        assert.equal(registered.get('find_worldbook'), lookup)
        assert.equal(await lookup.execute({}), '查到了')
        assert.equal(registered.size, 0)
        runner.requestContext(session.id).writingPreparation.receiveVariableReply('{"facts":["塔门开着。"]}')
        session.append('turn/end', { reason: { kind: 'completed' } })
      })() }, async whenIdle() { await work } }, async dispose() {} }
    }
  } })
  try {
    await runner.run({ task: 'plugin', sessionId: 'parent', selection: { provider: 'fixture', model: 'fixture' },
      ownPrefix: true, system: '写作资料', taskText: '查询场景资料', maxToolCalls: 2,
      writingPreparation: { receiveVariableReply: text => { reply = text } },
      tools: [{ name: 'find_worldbook', parameters: { type: 'object' } }],
      onToolCall: () => { lookups++; return '查到了' }, acceptWithoutText: () => true })
    assert.equal(lookups, 2)
    assert.equal(reply, '{"facts":["塔门开着。"]}')
  } finally { await runner.dispose() }
})

// Rule lookups that ran the round's budget out (a model retrying a refused action) never lock out the submission that
// saves the variables: it keeps its own attempts, outside the budget.
test('settlement: with the lookup budget spent the variable submission still goes through', async () => {
  const { MVU_SUBMIT_UPDATE_TOOL } = await import('../tavern-plugin/lib/domain/mvu-background-settlement.js')
  const lookup = { name: 'tavern_check', parameters: { type: 'object' } }
  const registered = new Map(), results = [], calls = []
  let work = Promise.resolve(), submitted = false
  const session = { id: 'settle-budget', events: [], append(type, data) { this.events.push({ type, data }) } }
  const runner = createBackgroundAgentRunner({ id: () => session.id, backgroundTools: [lookup, MVU_SUBMIT_UPDATE_TOOL], agents: {
    get: () => ({ id: 'parent', session: { header: {} } }),
    async create(options) {
      await options.setup({ systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
        tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } } })
      return { agent: { session, followup() { work = (async () => {
        for (let index = 0; index < 4; index++) results.push(await registered.get('tavern_check').execute({}))
        results.push(await registered.get('mvu_submit_update').execute({ operations: [] }))
        session.append('assistant/message', { message: { content: [{ type: 'text', text: '完成' }] } })
      })() }, async whenIdle() { await work } }, async dispose() {} }
    }
  } })
  try {
    await runner.run({ sessionId: 'parent', persistent: true, task: 'settlement', selection: { provider: 'test', model: 'test' }, messages: [],
      tools: [lookup, MVU_SUBMIT_UPDATE_TOOL], maxToolCalls: 3, toolLimitMessage: '查询已用完',
      stopToolsWhen: () => submitted, acceptWithoutText: () => submitted,
      onToolCall: async call => { calls.push(call.name); if (call.name === 'mvu_submit_update') submitted = true; return JSON.stringify({ ok: true }) } })
    assert.match(results[3], /查询已用完/)
    assert.deepEqual(calls, ['tavern_check', 'tavern_check', 'tavern_check', 'mvu_submit_update'])
  } finally { await runner.dispose() }
})

test('后台 Agent 白名单防御 DSH 宿主注入（PTC/CUA/未来未知插件的 system section 与 messages）', async () => {
  const { readFileSync } = await import('node:fs')
  const patchText = readFileSync(new URL('../tavern-plugin/cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patchText, /- id: ui-cua\s+disabled: true/)
  assert.match(patchText, /- id: cua-runtime\s+disabled: true/)

  const preStepHooks = []
  let assembleHook
  let llmStreamHook
  let forwardedRequest
  const session = { id: 'bg-ptc-filter', events: [], append(type, data) { this.events.push({ type, data }) } }
  let work
  const runner = createBackgroundAgentRunner({ id: () => session.id, agents: {
    get: () => ({ session: { header: {} } }),
    async create(options) {
      await options.setup({
        systemPrompt: { section() {}, suppressRuntimeContext() {} },
        llm: { stream(req) { forwardedRequest = req; return (async function * () {})() } },
        on(event, handler, opts) {
          if (event === 'agent/pre-step') { if (opts?.prepend) preStepHooks.unshift(handler); else preStepHooks.push(handler) }
          if (event === 'system-prompt/assemble') assembleHook = handler
          if (event === 'llm/stream') llmStreamHook = handler
        },
        tools: { restrict() {}, register() { return () => {} } }
      })
      return { agent: { session, followup() { work = Promise.resolve().then(() => {
        session.append('assistant/message', { message: { content: [{ type: 'text', text: 'ok' }] } })
      }) }, async whenIdle() { await work } }, async dispose() {} }
    }
  } })
  try {
    await runner.run({ task: 'plugin', sessionId: 'parent', selection: { provider: 'fixture', model: 'fixture' },
      ownPrefix: true, system: '系统提示', taskText: '执行后台任务' })
    assert.ok(preStepHooks.length > 0)
    assert.equal(typeof assembleHook, 'function')
    assert.equal(typeof llmStreamHook, 'function')

    // 1. system-prompt/assemble 白名单：拦掉 PTC/CUA/working-directory:current/未来未知宿主段，保留 deployment:persona 与 tavern:*
    const assembled = await assembleHook({}, {}, async () => ({
      sections: [
        { name: 'deployment:persona', text: '后台系统提示' },
        { name: 'tavern:system-append', text: '酒馆附加指令' },
        { name: 'tools:ptc-only', text: 'run_code is the only tool you can call directly' },
        { name: 'tools:sdk', text: 'declare function cua_run_code()' },
        { name: 'future-dsh-feature:guide', text: 'Some future DSH feature prompt' },
        { name: 'tool:cua_run_code', text: 'CUA tool prompt' }
      ],
      contexts: [
        { name: 'working-directory:current', text: 'Current working directory: "/tmp/resources".' },
        { name: 'tavern:custom-context', text: '酒馆自定义上下文' }
      ],
      tools: [{ name: 'cua_run_code' }]
    }))
    assert.deepEqual(assembled.sections.map(s => s.name), ['deployment:persona', 'tavern:system-append'])
    assert.deepEqual(assembled.contexts.map(c => c.name), ['tavern:custom-context'])
    assert.deepEqual(assembled.tools, [])

    // 2. agent/pre-step 白名单：拦掉 PTC reminder、未知宿主 user/developer 注入，保留酒馆任务与玩家消息
    const ptcReminder = {
      role: 'user',
      content: [{ type: 'text', text: '<system-reminder>\nThis session has a fresh persistent PTC environment for `cua_run_code`.\n</system-reminder>' }]
    }
    const unknownHostInjection = {
      role: 'user',
      source: { kind: 'plugin:@deepseek-ai/dsh-future-feature' },
      content: [{ type: 'text', text: 'New host mode instructions without system-reminder tag' }]
    }
    const devInjection = {
      role: 'developer',
      content: [{ type: 'text', text: 'Host developer notice' }]
    }
    const tavernTask = {
      role: 'user',
      source: { kind: 'plugin:dsh-tavern', task: 'plugin' },
      content: [{ type: 'text', text: '执行后台任务' }]
    }
    const filtered = await preStepHooks[0]({}, async () => ({
      kind: 'enter',
      messages: [ptcReminder, unknownHostInjection, devInjection, tavernTask]
    }))
    assert.deepEqual(filtered.messages, [tavernTask])

    // 3. llm/stream 模型边界兜底：旧常驻后台会话里已残留的 PTC reminder 与 working-directory:current 快照同样会被剥离
    const legacyWorkingDirSnapshot = {
      role: 'system',
      source: {
        kind: 'system-prompt',
        sections: [{ name: 'working-directory:current', text: 'Current working directory: "/tmp/resources".' }]
      },
      content: [{ type: 'text', text: 'Current working directory: "/tmp/resources".' }]
    }
    forwardedRequest = null
    await llmStreamHook({ sessionId: session.id, messages: [legacyWorkingDirSnapshot, ptcReminder, unknownHostInjection, tavernTask] }, () => {})
    assert.deepEqual(forwardedRequest?.messages, [tavernTask])
  } finally { await runner.dispose() }
})

test('a task whose budget closes its tools keeps the submission outside the budget', async () => {
  const registered = new Map()
  const session = { id: 'own-prefix-budget', events: [], append(type, data) { this.events.push({ type, data }) } }
  let work, saved = null
  const runner = createBackgroundAgentRunner({ id: () => session.id, agents: {
    get: () => ({ session: { header: {} } }),
    async create(options) {
      await options.setup({ systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
        tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } } })
      return { agent: { session, followup() { work = (async () => {
        await registered.get('find_worldbook').execute({})
        await registered.get('find_worldbook').execute({})
        assert.equal(registered.has('find_worldbook'), false, 'the budget closes the lookups')
        await registered.get('save_result').execute({ text: '门开着' })
        assert.equal(registered.size, 0)
        session.append('turn/end', { reason: { kind: 'completed' } })
      })() }, async whenIdle() { await work } }, async dispose() {} }
    }
  } })
  try {
    await runner.run({ task: 'plugin', sessionId: 'parent', selection: { provider: 'fixture', model: 'fixture' }, ownPrefix: true, system: '资料', taskText: '查询', maxToolCalls: 2,
      tools: [{ name: 'find_worldbook', parameters: { type: 'object' } }, { name: 'save_result', parameters: { type: 'object' }, countsTowardLimit: false }],
      stopToolsWhen: () => saved !== null, acceptWithoutText: () => saved !== null,
      onToolCall: call => { if (call.name === 'save_result') saved = call.arguments.text; return '{}' } })
    assert.equal(saved, '门开着')
  } finally { await runner.dispose() }
})

test('candidate and settlement reject terminal failure even after text and a tool submission', async () => {
  for (const task of ['candidate','settlement']) for (const reason of [{kind:'error',error:{message:'transport failed'}},{kind:'aborted',reason:{kind:'user'}}]) {
    const registered = new Map()
    let work, submitted = false
    const session = {id:'failed-background',events:[],append(type,data){this.events.push({type,data})}}
    const runner = createBackgroundAgentRunner({id:()=>session.id,agents:{
      get:()=>({session:{header:{}}}),
      async create(options){
        await options.setup({systemPrompt:{section(){},suppressRuntimeContext(){}},on(){},tools:{restrict(){},register(tool){registered.set(tool.name,tool)}}})
        return {agent:{session,followup(){work=(async()=>{
          await registered.get('submit_result').execute({})
          session.append('assistant/message',{message:{content:[{type:'text',text:'partial result'}]}})
          session.append('turn/end',{reason})
        })()},async whenIdle(){await work}},async dispose(){}}
      }
    }})
    try {
      await assert.rejects(runner.run({sessionId:'parent',task,selection:{provider:'test',model:'fake'},messages:[],
        tools:[{name:'submit_result',parameters:{type:'object'}}],onToolCall:async()=>{submitted=true;return '{}'},acceptWithoutText:()=>submitted
      }), /transport failed|已中断/)
      assert.equal(submitted,true)
    } finally {await runner.dispose()}
  }
})

import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'

test('后台固定背景只保存一次，连续候选、结算和恢复均进入固定 system 而非剧情历史', async () => {
  const packets = []
  const events = []
  const history = []
  const planner = createContextPlanner({ prompt: () => '' })
  const card = { name: '测试人物', description: '固定背景A', personality: '固定性格', scenario: '固定场景', mes_example: '固定示例', system_prompt: '每轮系统要求', post_history_instructions: '每轮末尾要求' }
  let creates = 0
  let resumes = 0
  const savedPrefixes = new Map()
  const stablePrefixStorage = { async read(id) { return savedPrefixes.get(id) }, async write(id, value) { savedPrefixes.set(id, value) } }
  async function open(options) {
    const session = { id: 'background', events, append(type, data, intent) {
      const event = { type, data: structuredClone(data), ...(intent || {}) }
      events.push(event)
      if (type === 'user/message' && data.id === 'tavern-session-prefix:' + session.id && !history.some(message => message.id === data.id)) history.push(event.data)
      return event
    } }
    const variables = new Map()
    const sections = []
    let assemble, pending
    await options.setup({
      systemPrompt: { variable(name, value) { variables.set(name, value) }, section(value) { sections.push(value) }, suppressRuntimeContext() {} },
      tools: { restrict() {}, register() {} }, on(name, fn) { if (name === 'system-prompt/assemble') assemble = fn }
    })
    return {
      agent: {
        session,
        followup(message) { pending = (async () => {
          const assembly = await assemble(null, { agent: { session } }, async () => ({ sections, tools: [] }))
          const system = completeSystem(sections)
          history.push(message)
          const request = { sessionId: 'background', system, messages: history.slice() }
          packets.push({ system: request.system, messages: request.messages, text: message.content[0].text })
          events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '{"choices":[]}' }] } } })
        })() }, async whenIdle() { await pending }
      }, async dispose() {}
    }
  }
  const agents = {
    get: () => ({ id: 'parent', session: { header: {} } }),
    async create(options) { creates++; return open(options) },
    async resume(options) { resumes++; return open(options) }
  }
  let runner = createBackgroundAgentRunner({ agents, id: () => 'background', stablePrefixStorage })
  async function candidate(persistentSessionId = '') {
    const context = await planner.plan({ purpose: 'candidate', card, chat: { guides: [{ text: '最新Guide' }], posture: '最新姿势' }, task: '候选JSON规则', constantWorldBookContext: '固定世界设定' })
    return runner.run({ sessionId: 'parent', persistent: true, persistentSessionId, task: 'candidate', selection: { provider: 'test', model: 'fake' },
      system: context.taskText, backgroundContext: context.stableText, turnContext: context.dynamicText,
      systemPromptText: context.systemPromptText, postHistoryText: context.postHistoryText,
      candidateRequest: { text: '从正篇续上', guideText: context.guideText, guidance: '本轮候选意见' },
      messages: [{ role: 'assistant', content: [{ type: 'text', text: '最新正文' }] }]
    })
  }
  await candidate()
  await candidate('background')
  card.description = '固定背景B'
  card.post_history_instructions = '修改后的末尾要求'
  await candidate('background')
  await runner.dispose()
  runner = createBackgroundAgentRunner({ agents, stablePrefixStorage })
  await candidate('background')
  assert.equal(creates, 1)
  assert.equal(resumes, 1)
  const stableSystem = packets[0].system
  for (const [index, packet] of packets.entries()) {
    assert.equal(packet.system, stableSystem, '后台 system 必须跨轮次逐字稳定')
    assert.doesNotMatch(packet.system, /候选JSON规则/)
    assert.equal(packet.text.split('候选JSON规则').length - 1, 1, '完整任务协议只在本轮末尾追加一次')
    assert.match(packet.system, /固定背景A/)
    assert.match(packet.system, /固定世界设定/)
    const texts = packet.messages.map(message => message.content.map(block => block.text).join('')).join('\n')
    assert.equal(texts.split('固定背景A').length - 1, 0)
    assert.equal(texts.split('固定世界设定').length - 1, 0)
    assert.equal(packet.messages[0].source.form, 'snapshot')
    assert.doesNotMatch(texts, /固定背景B/)
    assert.match(packet.system, /每轮系统要求/)
    assert.doesNotMatch(packet.system, /每轮末尾要求|修改后的末尾要求|最新Guide|最新姿势/)
    assert.doesNotMatch(packet.text, /固定背景|固定性格|固定场景|固定示例|固定世界设定/)
    assert.doesNotMatch(packet.text, /每轮系统要求/)
    assert.match(packet.text, /最新正文/)
    assert.match(packet.text, /<candidate_directions>[\s\S]*最新Guide/)
    assert.doesNotMatch(packet.text, /最新姿势/, '暂停姿势总结后，候选请求应忽略存档中的旧姿势')
    assert.match(packet.text, /<regeneration_guidance>\n本轮候选意见\n<\/regeneration_guidance>/)
    assert.ok(packet.text.includes((index < 2 ? '每轮末尾要求' : '修改后的末尾要求') + '\n</post_history>\n\n<candidate_directions>'))
  }
  await runner.run({ sessionId: 'parent', persistent: true, persistentSessionId: 'background', task: 'settlement', selection: { provider: 'test', model: 'fake' }, system: '结算规则', messages: [], backgroundContext: '不应带入的候选背景', systemPromptText: '不应带入的系统要求', postHistoryText: '不应带入的末尾要求' })
  assert.equal(packets.at(-1).system, stableSystem, '结算与候选切换不得改写 system 前缀')
  assert.equal(packets.at(-1).text.split('结算规则').length - 1, 1)
  assert.doesNotMatch(packets.at(-1).system, /不应带入/)
  assert.match(packets.at(-1).system, /<card_system_scope>\nThe card system prompt below applies only to choice text\.\n<\/card_system_scope>\n\n<card_system>\n/)
  assert.match(packets.at(-1).system, /固定背景A/)
  assert.equal(events.filter(event => event.type === 'dsh-tavern/stable-prefix').length, 0)
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.id === 'tavern-session-prefix:background').length, 1)
  assert.equal(savedPrefixes.size, 0)
  await runner.dispose()
})

for (const rewindFails of [false, true]) test('后台 Surface 回退失败时停止任务: ' + rewindFails, async () => {
  const parent = { id: 'parent-session', session: { header: { cwd: '/tmp/tavern', delegationDepth: 0 } } }
  const sourceEvents = [
    { seq: 0, type: 'user/message', data: { text: '有效正文' } },
    { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: { source: { kind: 'model', provider: 'test', model: 'scripted' }, content: [{ type: 'text', text: '有效候选' }] } } },
    { seq: 2, type: 'turn/end', data: {} },
    { seq: 3, type: 'user/message', data: { text: '已废弃正文' } },
    { seq: 4, type: 'assistant/message', data: { turn: 2, step: 1, message: { source: { kind: 'model', provider: 'test', model: 'scripted' }, content: [{ type: 'text', text: '已废弃候选' }] } } },
    { seq: 5, type: 'turn/end', data: {} }
  ]
  const appendCalls = []
  let createCalls = 0
  let resumeCalls = 0, followups = 0
  const agents = {
    get(id) { return id === parent.id ? parent : undefined },
    async resume(options) {
      resumeCalls++
      assert.equal(options.resumeSessionId, 'old-candidate')
      const listeners = []
      await options.setup({
        systemPrompt: { section() {}, variable() {}, suppressRuntimeContext() {} },
        tools: { restrict() {}, register() {} },
        on(name, listener) { listeners.push({ name, listener }) }
      })
      const events = structuredClone(sourceEvents)
      let work = Promise.resolve()
      const child = {
        session: {
          events,
          surface: { nodes: [0, 1, 3, 4] },
          append(type, data, options) {
            if (rewindFails) throw new Error('fixture: 历史消息面不可回退')
            appendCalls.push({ type, data, options })
            events.push({ seq: events.length, type, data, ...(options || {}) })
          }
        },
        followup() {
          followups++
          work = Promise.resolve().then(function () {
            events.push({ seq: events.length, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '回退后候选' }] } } })
            events.push({ seq: events.length, type: 'turn/end', data: {} })
          })
        },
        async whenIdle() { await work }
      }
      return { agent: child, async dispose() {} }
    },
    async create() {
      createCalls++
      throw new Error('回退不应创建新的后台 Agent')
    }
  }
  const runner = createBackgroundAgentRunner({ agents, id: () => 'new-candidate' })
  const pending = runner.run({
    sessionId: parent.id,
    selection: { provider: 'test', model: 'scripted' },
    system: '候选规则', messages: [], tools: [], persistent: true,
    persistentSessionId: 'old-candidate', rewindTo: 2
  })

  if (rewindFails) { await assert.rejects(pending, /后台历史回退失败/); assert.equal(appendCalls.length, 0); assert.equal(createCalls, 0); assert.equal(followups, 0); return }
  const result = await pending
  assert.equal(result.traceSessionId, 'old-candidate')
  assert.equal(result.traceBoundary, rewindFails ? 7 : 12)
  assert.equal(resumeCalls, 1)
  assert.equal(createCalls, 0)
  if (rewindFails) { assert.equal(appendCalls.length, 0); return }
  // The replacement lands after the closed turn, so the rewind opens a turn for
  // it and closes it again: released V4 reads the replacement at the log tail.
  assert.deepEqual(appendCalls.map(call => call.type), ['turn/start', 'step/start', 'assistant/message', 'step/end', 'turn/end'])
  const written = appendCalls.find(call => call.type === 'assistant/message')
  assert.deepEqual(written.data.message.content, [])
  assert.deepEqual(written.options.surfaceOp, { op: 'replace', start: 3, end: 4 })
  assert.deepEqual(written.options.sourceEventSeqs, [3, 4])
})

test('整段回退失败时改用新的后台会话，旧会话退休 (#164)', async () => {
  const parent = { id: 'parent-session', session: { header: { cwd: '/tmp/tavern', delegationDepth: 0 } } }
  const source = { kind: 'model', provider: 'test', model: 'scripted' }
  const retired = [], ready = [], created = []
  function child(events, nodes, appendFails) {
    let work = Promise.resolve()
    return {
      session: {
        events, surface: { nodes },
        append(type, data, options) {
          if (appendFails && options?.surfaceOp?.op === 'replace') throw new Error('assistant/message embeds its source stream and cannot carry sourceEventSeqs')
          events.push({ seq: events.length, type, data, ...(options || {}) })
        }
      },
      followup() {
        work = Promise.resolve().then(function () {
          events.push({ seq: events.length, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '新会话结算' }] } } })
          events.push({ seq: events.length, type: 'turn/end', data: {} })
        })
      },
      async whenIdle() { await work }
    }
  }
  const setupCtx = () => ({ systemPrompt: { section() {}, variable() {}, suppressRuntimeContext() {} }, tools: { restrict() {}, register() {} }, on() {} })
  const agents = {
    get(id) { return id === parent.id ? parent : undefined },
    async resume(options) {
      assert.equal(options.resumeSessionId, 'old-background')
      await options.setup(setupCtx())
      return { agent: child([
        { seq: 0, type: 'user/message', data: { text: '第一轮' } },
        { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: { source, content: [{ type: 'text', text: '第一轮结算' }] } } },
        { seq: 2, type: 'turn/end', data: {} }
      ], [0, 1], true), async dispose() {} }
    },
    async create(options) {
      created.push(options.sessionId)
      await options.setup(setupCtx())
      return { agent: child([], [], true), async dispose() {} }
    }
  }
  const runner = createBackgroundAgentRunner({ agents, id: () => 'new-background',
    retirement: { async isRetired() { return false }, async retire(id, parentId) { retired.push([id, parentId]) } } })
  const result = await runner.run({
    sessionId: parent.id, task: 'settlement', selection: { provider: 'test', model: 'scripted' },
    system: '结算规则', messages: [], tools: [], persistent: true, persistentSessionId: 'old-background', rewindTo: -1,
    onPersistentSessionReady: id => ready.push(id)
  })
  assert.equal(result.traceSessionId, 'new-background')
  assert.deepEqual(created, ['new-background'])
  assert.deepEqual(retired, [['old-background', parent.id]])
  assert.deepEqual(ready, ['new-background'])
})

// internal cancellation must keep skipping the parallel director.
for (const task of ['settlement', 'stage-director']) test('manual stop cancels only the selected game/task: ' + task, async () => {
  let ready, finish, cancelled = 0;
  const started = new Promise(resolve => { ready = resolve; });
  const idle = new Promise(resolve => { finish = resolve; });
  const session = { id: 'stop-background', header: {}, events: [], append(type, data) { this.events.push({ type, data }); } };
  const runner = createBackgroundAgentRunner({ parallelTasks: ['stage-director'], id: () => session.id, agents: {
    get: () => ({ session: { header: {} } }),
    async create(options) {
      await options.setup({ systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {}, tools: { presentAs() {}, restrict() {}, register() { return () => {}; } } });
      return { agent: { session, followup() { ready(); }, whenIdle: () => idle,
        cancel(reason) { assert.equal(reason.kind, 'user'); cancelled++; finish(); }
      }, async dispose() {} };
    }
  } });
  const run = runner.run({ sessionId: 'game', persistent: true, task, selection: { provider: 'fake', model: 'fake' }, messages: [{role:'user',content:[{type:'text',text:'test'}]}], tools: task === 'stage-director' ? [{name:'submit_direction',parameters:{type:'object'}}] : [] });
  const rejected = assert.rejects(run);
  await Promise.race([started, run]);
  assert.equal(runner.cancel('other-game', {task}), 0);
  if (task === 'stage-director') {
    assert.equal(runner.cancel('game'), 0);
    assert.equal(cancelled, 0);
    assert.equal(runner.cancel('game', {task}), 1);
  } else assert.equal(runner.cancel('game'), 1);
  await rejected;
  assert.equal(cancelled, 1);
  assert.equal(runner.cancel('game'), 0);
  await runner.dispose();
});
for (const task of ['settlement']) test(task + ' 已有会话在明确更新人物卡后切换背景', async () => {
  let assemble, pending, revision = 0, background = '开局人物设定', backgroundReads = 0
  const seen = [], sections = []
  const session = { id: 'updated-' + task, header: {}, events: [], append(type, data) { const event = { type, data, seq: this.events.length + 1 }; this.events.push(event); return event } }
  const runner = createBackgroundAgentRunner({
    resolveStablePrefixRevision: async () => revision, resolveStablePrefix: async () => { backgroundReads++; return background },
    agents: { get: () => ({ session: { header: {} } }), async create(options) {
      await options.setup({ systemPrompt: { section(value) { sections.push(value) }, suppressRuntimeContext() {} }, tools: { restrict() {}, register() {} }, on(event, callback) { if (event === 'system-prompt/assemble') assemble = callback } })
      return { agent: { session, followup() { pending = (async () => {
        const result = await assemble({}, { agent: { session } }, async () => ({ sections: [], tools: [] }))
        seen.push(completeSystem(sections))
        session.append('assistant/message', { message: { content: [{ type: 'text', text: '完成' }] } })
      })() }, async whenIdle() { await pending } }, async dispose() {} }
    } }
  })
  try {
    for (const version of [0, 1, 1]) {
      revision = version; background = version ? '已确认的新版设定' : '开局人物设定'
      await runner.run({ sessionId: 'parent', persistent: true, task, selection: { provider: 'test', model: 'fake' }, messages: [], tools: [] })
    }
    assert.match(seen[0], /开局人物设定/)
    assert.doesNotMatch(seen[1], /开局人物设定/)
    assert.match(seen[1], /已确认的新版设定/)
    assert.equal(seen[1], seen[2])
    assert.equal(session.events.filter(e => e.data?.id === 'tavern-session-prefix:' + session.id + ':revision-1').length, 1)
    assert.equal(backgroundReads, 2, 'unchanged revision reuses the saved background')
  } finally { await runner.dispose() }
})

// same real runner with a stable catalogue, director and candidate controls.
test('stage-director isolates native tools/persona and preserves correction history; candidate retains its tools and uses model sampling', async () => {
  for (const task of ['stage-director', 'candidate']) {
    const director = task === 'stage-director'
    const registered = new Map(), sections = [], hooks = new Map(), followed = [], restrictions = [], modes = [], usages = []
    let mounted = 0, prefixes = 0, worldbooks = 0, appended = 0, concluded = 0, calls = 0
    const session = { id: 'isolated-' + task, header: {}, events: [], append(type, data) { this.events.push({ type, data }) } }
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'Completed reply data' }] }]
    const tool = { name: 'submit_direction', parameters: { type: 'object' } }
    const runner = createBackgroundAgentRunner({
      id: () => session.id,
      setupAgent: () => mounted++, systemAppend: () => { appended++; return 'GLOBAL APPEND' },
      backgroundTools: [{ name: 'posture_submit', parameters: { type: 'object' } }],
      resolveStablePrefix: () => { prefixes++; return 'FIXED PREFIX' },
      resolveCurrentWorldbook: () => { worldbooks++; return 'WORLDBOOK' },
      agents: {
        get: () => ({ id: 'parent', session: { header: {} } }),
        async create(options) {
          await options.setup({
            on(event, hook) { const list = hooks.get(event) || []; list.push(hook); hooks.set(event, list) },
            systemPrompt: { section(section) { sections.push(section) }, suppressRuntimeContext() {} },
            tools: { presentAs(mode) { modes.push(mode) }, restrict(input) { restrictions.push(input.allow) }, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } }
          })
          async function request(base) {
            const list = hooks.get('agent/request') || []
            const invoke = i => i === list.length ? base : list[i]({}, () => invoke(i + 1))
            return invoke(0)
          }
          return { agent: {
            session, followup(message) { followed.push(message) },
            async whenIdle() {
              if (director) {
                assert.deepEqual([...registered.keys()], ['submit_direction'])
                const history = [{ role: 'user', content: messages[0].content }]
                const first = await request({ tools: [tool], messages: history })
                assert.equal(first.messages, history)
                assert.equal(Object.hasOwn(first, 'temperature'), false)
                let feedback
                await assert.rejects(registered.get('submit_direction').execute({ beats: 'bad' }, { concludeTurn() { concluded++ } }), error => {
                  feedback = error.message
                  assert.equal(JSON.parse(feedback).errors[0].message, 'Fix beats[0]')
                  return true
                })
                assert.equal(concluded, 0)
                history.push({ role: 'assistant', content: [{ type: 'tool-call', name: 'submit_direction', id: 'call-1', arguments: { beats: 'bad' } }] }, { role: 'tool', content: [{ type: 'text', text: feedback }] })
                const inherited = Object.freeze({ tools: [tool], messages: history, temperature: 0.7 })
                const second = await request(inherited)
                assert.equal(second.messages, history, 'no correction history replacement/filtering')
                assert.equal(Object.hasOwn(second, 'temperature'), false, 'director drops inherited temperature on follow-up')
                assert.equal(inherited.temperature, 0.7)
                const streamGuard = (payload, next) => {
                  const list = hooks.get('llm/stream') || []
                  const invoke = i => i === list.length ? next() : list[i](payload, () => invoke(i + 1))
                  return invoke(0)
                }
                assert.throws(() => streamGuard({ sessionId: session.id, tools: [tool, { name: 'skill' }] }, () => {}), /only submit_direction/)
                streamGuard({ sessionId: session.id, tools: [tool] }, () => {})
                await registered.get('submit_direction').execute({ beats: [] }, { concludeTurn() { concluded++ } })
                assert.equal(concluded, 1)
                // tool-only settlements still expose the provider's disjoint usage buckets.
                session.append('assistant/message', { message: { content: [] }, usage: { inputTokens: 100, cacheReadTokens: 200, cacheWriteTokens: 30 } })
              } else {
                assert.deepEqual([...registered.keys()], ['posture_submit'])
                const tools = [{ name: 'skill' }, { name: 'posture_submit' }]
                assert.deepEqual((await request({ tools })).tools, tools)
                const outbound = await request(Object.freeze({ tools, messages, temperature: 0.7, topP: 0.9 }))
                assert.equal(outbound.tools, tools)
                assert.equal(outbound.messages, messages)
                assert.equal(outbound.topP, 0.9)
                assert.equal(Object.hasOwn(outbound, 'temperature'), false, `unexpected temperature: ${outbound.temperature}`)
                session.append('assistant/message', { message: { content: [{ type: 'text', text: 'candidate text' }] } })
              }
            }
          }, async dispose() {} }
        }
      }
    })
    try {
      const result = await runner.run({ sessionId: 'parent', task, persistent: false,
        selection: director ? { provider: 'test', model: 'fake' } : { provider: 'openai-official', model: 'gpt-6.3-astra' },
        ...(!director && { temperature: 0.8 }),
        system: 'DIRECTOR COMPLETE PERSONA', messages, tools: [tool], maxToolCalls: 3, onProviderUsage: usage => usages.push(usage),
        onToolCall: () => JSON.stringify(++calls === 1 ? {ok:false,retryable:true,errors:[{message:'Fix beats[0]'}]} : {ok:true}), stopToolsWhen: () => calls === 2, acceptWithoutText: () => calls > 0 })
      const system = completeSystem(sections)
      assert.deepEqual(usages, director ? [{ inputTokens: 330, cacheHitTokens: 200 }] : [])
      if (director) {
        assert.equal(result.text, '')
        assert.equal(system, 'DIRECTOR COMPLETE PERSONA')
        assert.equal(mounted, 1, 'the preset mount is still required for DSH agent wiring')
        assert.equal(prefixes + worldbooks + appended, 0)
        assert.deepEqual(modes, ['native'])
        assert.deepEqual(restrictions, [[]])
        // DSH session listeners require a message source (a missing one broke the live run).
        assert.deepEqual(followed.map(({ id, ...message }) => message), messages.map(message => ({ ...message, source: { kind: 'plugin:dsh-tavern' } })))
      } else {
        assert.equal(result.text, 'candidate text')
        assert.equal(mounted, 1)
        assert.equal(prefixes, 1)
        assert.equal(worldbooks, 1)
        assert.match(system, /GLOBAL APPEND/)
        assert.notEqual(system, 'DIRECTOR COMPLETE PERSONA')
        assert.deepEqual(modes, [])
        assert.deepEqual(restrictions, [['query_lorebook', 'web_search']])
        assert.match(followed[0].content[0].text, /DIRECTOR COMPLETE PERSONA/)
      }
    } finally { await runner.dispose() }
  }
})

test('host pressure compaction bypasses director but still configures candidate', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../tavern-plugin/lib/host/compaction.js', import.meta.url), 'utf8')
  const start = source.indexOf("  ctx.on('agent/pre-step', async (payload, next) => {\n    const id = payload.agent.session.id\n    const background = backgroundAgentRunner.requestContext(id)")
  const end = source.indexOf("  }, { prepend: true })", start)
  assert.ok(start > 0 && end > start)
  let configured = 0, compactions = 0
  for (const task of ['stage-director', 'candidate']) {
    const host = { on(_event, callback) { this.callback = callback } }
    const engine = { async compactIfNeeded() { compactions++ } }
    new Function('ctx', 'backgroundAgentRunner', 'configureAgentCompaction', 'pendingCompactionMessages', 'checkedCompactionPressure', source.slice(start, end) + '  })')(host,
      { requestContext: () => ({ task }) }, async () => { configured++; return engine }, new Map(), new Set())
    assert.equal(await host.callback({ agent: { session: { id: task } }, messages: [], signal: new AbortController().signal }, () => 'entered'), 'entered')
    assert.equal(configured, task === 'stage-director' ? 0 : 1)
    assert.equal(compactions, task === 'stage-director' ? 0 : 1)
  }
})

test('插件结算工具只在当前结算任务注册，说明附在本轮任务后', async () => {
  const registered = new Map(), texts = [], results = []
  const pluginCalls = [], toolGames = []
  let work = Promise.resolve(), script = async () => {}
  const pluginSettlement = {
    tools: async ({ gameId }) => { toolGames.push(gameId); return [{ name: 'anchor_submit', description: '提交锚点', parameters: { type: 'object' }, countsTowardLimit: false }] },
    sections: async ({ gameId, turn }) => [{ text: gameId + ' 第 ' + turn + ' 轮记录锚点' }],
    calls: context => async (name, args) => { pluginCalls.push([context, name, args]); return JSON.stringify({ ok: true }) }
  }
  const runner = createBackgroundAgentRunner({
    id: () => 'background-plugin-tools',
    backgroundTools: [{ name: 'posture_submit', parameters: { type: 'object' } }, { name: 'candidate_submit', parameters: { type: 'object' } }],
    settlementItems: () => createSettlementItems({ plugins: () => pluginSettlement }),
    pluginCandidate: () => ({ sections: async ({ gameId }) => [{ text: gameId + ' 候选多给探索选项' }] }),
    agents: {
      get: () => ({ id: 'parent', session: { header: {} } }),
      async create(options) {
        await options.setup({
          systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
          tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } }
        })
        const session = { id: 'background-plugin-tools', events: [], append(type, data) { this.events.push({ type, data }) } }
        return { agent: { session,
          followup(message) { texts.push(message.content[0].text); work = (async () => { await script(); session.append('assistant/message', { message: { content: [{ type: 'text', text: '完成' }] } }) })() },
          async whenIdle() { await work } }, async dispose() {} }
      }
    }
  })
  try {
    let submitted = false
    script = async () => {
      results.push(await registered.get('anchor_submit').execute({ text: '门' }))
      results.push(await registered.get('posture_submit').execute({}))
      results.push(await registered.get('anchor_submit').execute({ text: '迟到' }))
    }
    await runner.run({ sessionId: 'parent', persistent: true, task: 'settlement', turn: 4, selection: { provider: 'test', model: 'test' },
      messages: [], tools: [{ name: 'posture_submit', parameters: { type: 'object' } }],
      stopToolsWhen: () => submitted, acceptWithoutText: () => submitted,
      onToolCall: async call => { if (call.name === 'posture_submit') submitted = true; return JSON.stringify({ ok: true }) } })
    assert.ok(!registered.has('anchor_submit'), 'plugin tools are removed at the end of settlement')
    assert.deepEqual(toolGames, ['parent'], 'the list is resolved once for this settlement')
    assert.deepEqual(pluginCalls, [[{ gameId: 'parent', turn: 4 }, 'anchor_submit', { text: '门' }]])
    assert.match(results[2], /提交结算之前/, 'after the final submission a plugin tool is refused')
    assert.match(texts[0], /<plugin_settlement>[\s\S]*Plugin tools available this turn: anchor_submit\. This list is current[\s\S]*parent 第 4 轮记录锚点/)

    script = async () => { assert.ok(!registered.has('anchor_submit'), 'candidate cannot call a settlement tool') }
    await runner.run({ sessionId: 'parent', persistent: true, task: 'candidate', selection: { provider: 'test', model: 'test' },
      messages: [], tools: [{ name: 'candidate_submit', parameters: { type: 'object' } }], onToolCall: async () => '{}' })
    assert.deepEqual(toolGames, ['parent'], 'candidate does not resolve settlement tools')
    assert.equal(pluginCalls.length, 1)
    assert.doesNotMatch(texts[1], /<plugin_settlement>/)
    assert.match(texts[1], /<plugin_task>\n<plugin_choice_requirements>\nparent 候选多给探索选项/)
  } finally { await runner.dispose() }
})

test('插件后台任务：独立的一次性会话，插件工具注册在这个会话里并交给插件执行，结束后撤销', async () => {
  const registered = new Map(), texts = [], results = [], created = []
  let work = Promise.resolve(), script = async () => {}
  const runner = createBackgroundAgentRunner({
    id: () => 'plugin-task-' + created.length,
    backgroundTools: [{ name: 'posture_submit', parameters: { type: 'object' } }],
    agents: {
      get: () => ({ id: 'parent', session: { header: {} } }),
      async create(options) {
        created.push(options)
        await options.setup({
          systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
          tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } }
        })
        const session = { id: 'plugin-task', events: [], append(type, data) { this.events.push({ type, data }) } }
        return { agent: { session,
          followup(message) { texts.push(message.content[0].text); work = (async () => { await script(); session.append('assistant/message', { message: { content: [{ type: 'text', text: '推演完成' }] } }) })() },
          async whenIdle() { await work } }, async dispose() {} }
      }
    }
  })
  try {
    const calls = []
    script = async () => {
      results.push(await registered.get('world_advance').execute({ days: 15 }))
      results.push(await registered.get('posture_submit').execute({}))
    }
    const result = await runner.run({ sessionId: 'parent', persistent: false, task: 'plugin', pluginName: 'world-sim', selection: { provider: 'test', model: 'test' },
      system: '按日期推进世界', messages: [], tools: [{ name: 'world_advance', description: '推进', parameters: { type: 'object' } }],
      onToolCall: async call => { calls.push(call); return JSON.stringify({ ok: true }) } })
    assert.equal(result.text, '推演完成')
    assert.deepEqual(calls, [{ name: 'world_advance', arguments: { days: 15 } }])
    assert.match(results[1], /不允许调用 posture_submit/)
    assert.match(texts[0], /Task type: plugin task[\s\S]*<task_requirements>\n按日期推进世界/)
    assert.equal(registered.has('world_advance'), false, '任务结束后撤销插件工具')

    // A model that keeps calling a tool this task refuses is stopped, not left to loop until the timeout.
    let concluded = 0
    script = async () => { for (let index = 0; index < 20; index++) results.push(await registered.get('posture_submit').execute({}, { concludeTurn() { concluded++ } })) }
    results.length = 0
    await runner.run({ sessionId: 'parent', persistent: false, task: 'plugin', pluginName: 'world-sim', selection: { provider: 'test', model: 'test' },
      system: '按日期推进世界', messages: [], tools: [{ name: 'world_advance', description: '推进', parameters: { type: 'object' } }], maxToolCalls: 3, onToolCall: async () => '{}' })
    assert.match(results[2], /不允许调用/)
    assert.match(results[3], /多次调用了当前任务不允许的工具，本轮结束/)
    assert.ok(concluded >= 1)
  } finally { await runner.dispose() }
})

test('插件结算工具 required 收卷控制：无必交立刻收卷、同轮交齐零多余开销、先交主结算后补交、未交齐返回缺失列表 (#1899)', async () => {
  const { createSettlementItems } = await import('../tavern-plugin/lib/domain/background-pipeline.js')
  const registered = new Map()
  const texts = []
  let script = async () => {}
  let anchorRequired = false
  let anchorHandler = async () => JSON.stringify({ ok: true })
  const pluginGroup = {
    tools: async () => [
      { name: 'narrative_anchor_read', description: '读取锚点', parameters: { type: 'object' }, countsTowardLimit: false, required: false },
      { name: 'narrative_anchor_submit', description: '提交锚点', parameters: { type: 'object' }, countsTowardLimit: false, required: anchorRequired }
    ],
    sections: async () => [{ text: '本轮请记录叙事锚点' }],
    calls() {
      return async (name, args) => {
        if (name === 'narrative_anchor_read') return JSON.stringify({ ok: true, turn: 12 })
        return anchorHandler(args)
      }
    }
  }
  const settlementItems = createSettlementItems({ plugins: () => pluginGroup })
  const runner = createBackgroundAgentRunner({
    id: () => 'req-settle-session',
    backgroundTools: [{ name: 'mvu_submit_update', description: '提交变量', parameters: { type: 'object' }, countsTowardLimit: false }],
    settlementItems: () => settlementItems,
    agents: {
      get: () => ({ id: 'parent', session: { header: {} } }),
      async create(options) {
        let work = Promise.resolve()
        await options.setup({
          systemPrompt: { section() {}, suppressRuntimeContext() {} }, on() {},
          tools: { restrict() {}, register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } }
        })
        const session = { id: 'req-settle-session', events: [], append(type, data) { this.events.push({ type, data }) } }
        return { agent: { session,
          followup(message) { texts.push(message.content[0].text); work = (async () => { await script(); session.append('assistant/message', { message: { content: [{ type: 'text', text: '' }] } }) })() },
          async whenIdle() { await work } }, async dispose() {} }
      }
    }
  })
  const runSettlement = async (onSubmit) => {
    let settled = false
    return runner.run({
      sessionId: 'parent', persistent: true, task: 'settlement', turn: 12,
      selection: { provider: 'test', model: 'test' }, system: '变量结算', messages: [],
      tools: [{ name: 'mvu_submit_update', description: '提交变量', parameters: { type: 'object' }, countsTowardLimit: false }],
      stopToolsWhen: () => settled,
      acceptWithoutText: () => settled,
      onToolCall: async call => {
        if (call.name === 'mvu_submit_update') { settled = true; return onSubmit ? onSubmit(call) : JSON.stringify({ ok: true }) }
        return JSON.stringify({ ok: false })
      }
    })
  }
  try {
    // 1. 无 required 工具：mvu_submit_update 成功后立刻 concludeTurn
    anchorRequired = false
    let concluded = 0
    let mvuOut = ''
    script = async () => {
      mvuOut = await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
    }
    const r1 = await runSettlement()
    assert.equal(concluded, 1, '无必交工具时主结算提交后应立刻 concludeTurn')
    assert.equal(r1.missingRequiredTools, undefined)
    assert.equal(JSON.parse(mvuOut).pendingRequiredTools, undefined)
    assert.doesNotMatch(texts.at(-1), /Required this turn:/)

    // An additional tool step after acceptance must also end the turn.
    concluded = 0
    let commits = 0
    script = async () => {
      const tool = registered.get('mvu_submit_update')
      await tool.execute({ operations: [] }, { concludeTurn() {} })
      const duplicate = await tool.execute({ operations: [] }, { concludeTurn() { concluded++ } })
      assert.equal(JSON.parse(duplicate).retryable, false)
    }
    await runSettlement(() => { commits++; return JSON.stringify({ ok: true }) })
    assert.equal(commits, 1)
    assert.equal(concluded, 1, '重复提交已完成的结算时应结束后续工具步')

    // 2. 有 required 工具且同轮交齐（顺序 A：先 mvu 后 anchor）-> 立刻 concludeTurn，零多余步数
    anchorRequired = true
    concluded = 0
    script = async () => {
      await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
      assert.equal(concluded, 0, '同批中主结算先跑完但必交工具未完成时不得提前 concludeTurn')
      await registered.get('narrative_anchor_submit').execute({ text: '锚点' }, { concludeTurn() { concluded++ } })
    }
    const r2a = await runSettlement()
    assert.equal(concluded, 1, '同轮交齐后立即 concludeTurn')
    assert.equal(r2a.missingRequiredTools, undefined)
    assert.match(texts.at(-1), /Required this turn: narrative_anchor_submit/)

    // 2b. 有 required 工具且同轮交齐（顺序 B：先 anchor 后 mvu）-> 立刻 concludeTurn
    concluded = 0
    script = async () => {
      await registered.get('narrative_anchor_submit').execute({ text: '锚点' }, { concludeTurn() { concluded++ } })
      assert.equal(concluded, 0)
      await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
    }
    const r2b = await runSettlement()
    assert.equal(concluded, 1)
    assert.equal(r2b.missingRequiredTools, undefined)

    // 3. 先交 mvu_submit_update，下一轮先读再补交（首次失败不收卷，重试成功立刻收卷）
    concluded = 0
    let failOnce = true
    anchorHandler = async () => {
      if (failOnce) { failOnce = false; return JSON.stringify({ ok: false, error: '临时校验失败' }) }
      return JSON.stringify({ ok: true })
    }
    let dupMvu = '', readRes = '', failAnchor = '', okAnchor = ''
    script = async () => {
      mvuOut = await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
      assert.equal(concluded, 0)
      dupMvu = await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
      readRes = await registered.get('narrative_anchor_read').execute({}, { concludeTurn() { concluded++ } })
      failAnchor = await registered.get('narrative_anchor_submit').execute({ text: 'bad' }, { concludeTurn() { concluded++ } })
      assert.equal(concluded, 0, '必交工具失败不算完成，不得提前 concludeTurn')
      okAnchor = await registered.get('narrative_anchor_submit').execute({ text: 'ok' }, { concludeTurn() { concluded++ } })
    }
    const r3 = await runSettlement()
    assert.deepEqual(JSON.parse(mvuOut).pendingRequiredTools, ['narrative_anchor_submit'])
    assert.match(JSON.parse(mvuOut).nextAction, /narrative_anchor_submit/)
    assert.match(JSON.parse(dupMvu).message, /narrative_anchor_submit/)
    assert.equal(JSON.parse(readRes).ok, true, '必交工具未完成前仍允许调用只读插件工具')
    assert.equal(JSON.parse(failAnchor).ok, false)
    assert.equal(JSON.parse(okAnchor).ok, true)
    assert.equal(concluded, 1, '补交成功后立即 concludeTurn')
    assert.equal(r3.missingRequiredTools, undefined)

    // 4. required 工具最终未调用或仅失败 -> 返回 missingRequiredTools
    concluded = 0
    anchorHandler = async () => JSON.stringify({ ok: false, error: '写入失败' })
    script = async () => {
      await registered.get('mvu_submit_update').execute({ operations: [] }, { concludeTurn() { concluded++ } })
      await registered.get('narrative_anchor_submit').execute({ text: 'bad' }, { concludeTurn() { concluded++ } })
    }
    const r4 = await runSettlement()
    assert.equal(concluded, 0)
    assert.deepEqual(r4.missingRequiredTools, ['narrative_anchor_submit'])
  } finally { await runner.dispose() }
})

test('玩法成员按 checkpoint 回退时不依赖 Session.fromRestore', async () => {
  const parent = { id: 'parent-session', session: { header: { cwd: '/tmp/tavern', delegationDepth: 0 } } }
  const source = { kind: 'model', provider: 'test', model: 'scripted' }

  function createSplitLayoutSession(initialEvents) {
    const events = initialEvents.map(event => structuredClone(event))
    const nodes = []
    for (const event of events) {
      if (event.surfaceOp === 'append') nodes.push(event.seq)
      else if (event.surfaceOp?.op === 'replace') {
        const start = event.surfaceOp.startSeq ?? event.surfaceOp.start
        const end = event.surfaceOp.endSeq ?? event.surfaceOp.end
        const first = nodes.indexOf(start), last = nodes.indexOf(end)
        nodes.splice(first, last - first + 1, event.seq)
      }
    }
    class SplitSession {
      constructor() {
        this.id = 'actor-session'
        this.header = { version: 4, cwd: '/tmp/tavern' }
        this.events = events
        this.surface = { get nodes() { return nodes } }
      }
      eventAt(seq) { return events[seq] }
      append(type, data, intent) {
        const seq = events.length
        const event = { seq, type, data, ...(intent || {}) }
        events.push(event)
        if (intent?.surfaceOp === 'append') nodes.push(seq)
        else if (intent?.surfaceOp?.op === 'replace') {
          const start = intent.surfaceOp.startSeq ?? intent.surfaceOp.start
          const end = intent.surfaceOp.endSeq ?? intent.surfaceOp.end
          const first = nodes.indexOf(start), last = nodes.indexOf(end)
          nodes.splice(first, last - first + 1, seq)
        }
        return event
      }
    }
    assert.equal(typeof SplitSession.fromRestore, 'undefined')
    return new SplitSession()
  }

  for (const withLaterSummary of [false, true]) {
    const baseEvents = [
      { seq: 0, type: 'turn/start', data: { turn: 1 } },
      { seq: 1, type: 'step/start', data: { turn: 1, step: 1 } },
      { seq: 2, type: 'user/message', surfaceOp: 'append', data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '第一夜' }], source: { kind: 'user' } } },
      { seq: 3, type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', source, content: [{ type: 'text', text: '第一夜发言' }] } } },
      { seq: 4, type: 'step/end', data: { turn: 1, step: 1 } },
      { seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      { seq: 6, type: 'turn/start', data: { turn: 2 } },
      { seq: 7, type: 'step/start', data: { turn: 2, step: 1 } },
      { seq: 8, type: 'user/message', surfaceOp: 'append', data: { id: 'u2', role: 'user', content: [{ type: 'text', text: '第二夜（未来分支）' }], source: { kind: 'user' } } },
      { seq: 9, type: 'assistant/message', surfaceOp: 'append', data: { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', source, content: [{ type: 'text', text: '第二夜发言' }] } } },
      ...(withLaterSummary ? [{
        seq: 10, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 2, endSeq: 9 }, sourceEventSeqs: [2, 3, 8, 9],
        data: { id: 'summary-1', role: 'user', content: [{ type: 'text', text: '包含未来秘密的摘要' }], source: { kind: 'compact-checkpoint', compactionId: 'c1' } }
      }] : []),
      { seq: withLaterSummary ? 11 : 10, type: 'step/end', data: { turn: 2, step: 1 } },
      { seq: withLaterSummary ? 12 : 11, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
    ]
    const session = createSplitLayoutSession(baseEvents)
    let work = Promise.resolve()
    const agents = {
      get(id) { return id === parent.id ? parent : undefined },
      async resume(options) {
        await options.setup({ systemPrompt: { section() {}, variable() {}, suppressRuntimeContext() {} }, tools: { restrict() {}, register() {} }, on() {} })
        return {
          agent: {
            session,
            phase: { kind: 'idle', lastTurn: 2 },
            followup() {
              work = Promise.resolve().then(() => {
                session.append('turn/start', { turn: 4 })
                session.append('step/start', { turn: 4, step: 1 })
                session.append('assistant/message', { turn: 4, step: 1, message: { id: 'a3', role: 'assistant', source, content: [{ type: 'text', text: '回退后的新发言' }] } }, { surfaceOp: 'append' })
                session.append('step/end', { turn: 4, step: 1 })
                session.append('turn/end', { turn: 4, reason: { kind: 'completed' } })
              })
            },
            async whenIdle() { await work }
          },
          async dispose() {}
        }
      },
      async create() { throw new Error('不应重建会话') }
    }
    const runner = createBackgroundAgentRunner({ agents, id: () => 'unused' })
    const result = await runner.run({
      sessionId: parent.id,
      task: 'actor',
      actor: { title: '狼人1号' },
      selection: { provider: 'test', model: 'scripted' },
      system: '狼人杀角色',
      messages: [{ role: 'user', content: [{ type: 'text', text: '重试当前行动' }] }],
      tools: [],
      persistent: true,
      persistentSessionId: 'actor-session',
      checkpoint: { traceSessionId: 'actor-session', traceBoundary: 5 }
    })
    assert.equal(result.text, '回退后的新发言')
    const visibleTexts = session.surface.nodes
      .map(seq => session.eventAt(seq))
      .flatMap(event => event?.data?.message?.content ?? event?.data?.content ?? [])
      .map(block => block?.text)
      .filter(Boolean)
    assert.ok(visibleTexts.includes('第一夜'), '应保留边界内的历史消息')
    assert.ok(visibleTexts.includes('第一夜发言'), '应保留边界内的历史回复')
    assert.ok(!visibleTexts.includes('第二夜（未来分支）'), '不应残留未来分支消息')
    assert.ok(!visibleTexts.includes('包含未来秘密的摘要'), '不应残留覆盖旧历史的未来摘要')
    assert.ok(visibleTexts.includes('回退后的新发言'))
  }
})

test('replacing a resident non-gameConversation session retires the displaced session', async () => {
  const retired = []
  const onRetired = []
  const disposed = []
  let seq = 0
  const parent = { id: 'parent-displace', session: { header: {}, events: [], append() {} } }
  const makeAgent = id => {
    const events = []
    const session = {
      id,
      header: { id, version: 4, parentSession: parent.id },
      events,
      surface: { nodes: [] },
      append(type, data) { const event = { seq: events.length, type, data }; events.push(event); return event }
    }
    let work = Promise.resolve()
    return {
      session,
      followup() {
        work = Promise.resolve().then(() => {
          session.append('assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text: '完成:' + id }] } })
        })
      },
      async whenIdle() { await work }
    }
  }
  const runner = createBackgroundAgentRunner({
    id: () => 'bg-' + (++seq),
    retirement: {
      async isRetired(id) { return retired.some(([retiredId]) => retiredId === id) },
      async retire(id, parentId) { retired.push([id, parentId]) }
    },
    onRetired: (id, parentId) => onRetired.push([id, parentId]),
    agents: {
      get: id => id === parent.id ? parent : undefined,
      async create(options) {
        await options.setup({
          systemPrompt: { section() {}, suppressRuntimeContext() {} },
          on() {},
          tools: { presentAs() {}, restrict() {}, register() { return () => {} } }
        })
        return { agent: makeAgent(options.sessionId), async dispose() { disposed.push(options.sessionId) } }
      }
    }
  })
  try {
    const first = await runner.run({
      sessionId: parent.id, task: 'settlement', persistent: true,
      selection: { provider: 'test', model: 'scripted' },
      system: '规则', messages: [], tools: []
    })
    assert.equal(first.traceSessionId, 'bg-1')
    const second = await runner.run({
      sessionId: parent.id, task: 'settlement', persistent: true, newSession: true,
      selection: { provider: 'test', model: 'scripted' },
      system: '规则', messages: [], tools: []
    })
    assert.equal(second.traceSessionId, 'bg-2')
    assert.deepEqual(retired, [['bg-1', parent.id]])
    assert.deepEqual(onRetired, [['bg-1', parent.id]])
    assert.deepEqual(disposed, ['bg-1'])
  } finally {
    await runner.dispose()
  }
})
