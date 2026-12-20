import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveSessionPluginEntries } from './fixtures/dsh-session-boot.mjs'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createBackgroundAgentRunner } from '../tavern-plugin/lib/background-agent-runner.js'
import { CANDIDATE_SUBMIT_TOOL, SCRIPT_POINT_TOOL, SCRIPT_READ_TOOL } from '../tavern-plugin/lib/domain/candidate-generation.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { registerWorldbookFileTools } from '../tavern-plugin/lib/tools/worldbook-files.js'
import { createSettlementItems } from '../tavern-plugin/lib/domain/background-pipeline.js'
import { createHistoryRecall, HISTORY_RECALL_TOOL } from '../tavern-plugin/lib/domain/history-recall.js'
import { createPluginApiBridge } from '../tavern-plugin/lib/host/plugin-api-bridge.js'
import { CHARACTER_DESIGN_READ_TOOL, CHARACTER_DESIGN_REUSE_TOOL, CHARACTER_DESIGN_SAVE_TOOL } from '../tavern-plugin/lib/domain/character-design-document.js'

async function resolveNativeToolEntries(bootUrl) {
  for (const name of ['dsh-tool-registry-native', 'dsh-tool-executor-native']) {
    const url = new URL('../../' + name + '/lib/index.js', bootUrl)
    if (await import(url).then(() => true, () => false)) return [{ id: name, url: url.href }]
  }
  for (const anchor of [bootUrl, new URL('../../dsh-base/lib/index.js', bootUrl)]) {
    try {
      const req = createRequire(anchor)
      for (const pkg of ['@deepseek-ai/dsh-tool-registry-native', '@deepseek-ai/dsh-tool-executor-native']) {
        try { return [{ id: pkg.slice('@deepseek-ai/'.length), url: pathToFileURL(req.resolve(pkg)).href }] } catch {}
      }
    } catch {}
  }
  return []
}

test('原生后台按需检索与重启保持缓存前缀且不复制前台召回正文', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot } = await import(bootUrl.href)
  const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
  const root = await mkdtemp(join(tmpdir(), 'tavern-filter-native-'))
  let ctx, parent, runner
  t.after(async () => {
    await runner?.dispose()
    await parent?.dispose()
    await ctx?.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const config = join(root, 'host.yml')
  const toolRuntime = await resolveNativeToolEntries(bootUrl)
  const sessionEntries = await resolveSessionPluginEntries(bootUrl)
  const entries = ['dsh-system-prompt', 'dsh-tools', 'dsh-agent', 'dsh-llm', 'dsh-session-projection', 'dsh-session-persistence-jsonl', 'dsh-token-meter', 'dsh-agent-loop']
    .map(name => ({ id: name, url: new URL('../../' + name + '/lib/index.js', bootUrl).href }))
  entries.splice(4, 0, ...sessionEntries)
  entries.splice(2, 0, ...toolRuntime)
  await writeFile(config, entries.map(({ id, url }) => '- id: ' + id + '\n  name: ' + url +
    (id === 'dsh-session-persistence-jsonl' ? '\n  config:\n    root: ' + join(root, 'sessions') + '\n    compression: none' : '')).join('\n'))
  ctx = await boot('background-worldbook-native-test', config)
  const requests = []
  let searchPhase = null, directLookup = false, designLookup = false, pointScript = false, callPlugin = false
  const searchCalls = []
  const worldbookPath = join(root, '少林.md')
  await writeFile(worldbookPath, '少林门规原文')
  const worldbookProjections = []
  let worldbook = { prefixContext: '常驻：旅店规矩', foregroundContext: '' }
  let callSearch = false
  let allowSearch = false
  let forumLookup = false, changeWhileAnswering, beforeAnswer
  const finishedRuns = []
  class Model extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(input) {
      requests.push(structuredClone({ sessionId: input.sessionId, system: input.messages.filter(message => message.role === 'system').flatMap(message => message.content).map(block => block.text || '').join('\n\n'), messages: input.messages, tools: input.tools }))
      const lookup = searchPhase === null ? null : searchPhase++
      if (lookup !== null) {
        const readTool = input.tools.find(tool => tool.name === 'query_lorebook')
        assert.match(readTool?.description, /一个连续字符串/)
        assert.match(readTool.parameters.properties.query.description, /保留标题中的空格.*候选 ID 单独填写/)
      }
      let block = { type: 'text', text: '结算完成' }
      if (changeWhileAnswering && input.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('铜铃响了'))) {
        const change = changeWhileAnswering
        changeWhileAnswering = undefined
        change()
      }
      if (beforeAnswer) {
        const hook = beforeAnswer
        beforeAnswer = undefined
        await hook()
      }
      if (forumLookup) {
        forumLookup = false
        block = { type: 'tool-call', id: 'forum-recall', name: HISTORY_RECALL_TOOL.name, arguments: '{"turn":2,"radius":0}' }
      } else if (callSearch) {
        callSearch = false
        block = { type: 'tool-call', id: 'web-' + requests.length, name: 'web_search', arguments: '{}' }
      } else if (pointScript) {
        pointScript = false
        block = { type: 'tool-call', id: 'point-' + requests.length, name: SCRIPT_POINT_TOOL.name, arguments: '{"position":3}' }
      } else if (callPlugin) {
        callPlugin = false
        block = { type: 'tool-call', id: 'plugin-' + requests.length, name: 'plugin_fixture_sync', arguments: '{}' }
      } else if (directLookup && lookup === 0) {
        block = { type: 'tool-call', id: 'lookup-' + requests.length, name: 'query_lorebook', arguments: JSON.stringify({ action: 'read', query: '少林' }) }
      } else if (!directLookup && (lookup === 0 || lookup === 1)) {
        block = { type: 'tool-call', id: 'lookup-' + requests.length, name: 'query_lorebook',
          arguments: JSON.stringify({ action: lookup === 0 ? 'search' : 'read', query: '少林' }) }
      } else if (designLookup && lookup === 2) {
        block = { type: 'tool-call', id: 'lookup-' + requests.length, name: 'character_design_read', arguments: '{}' }
      }
      yield { type: 'block-start', index: 0, blockType: block.type }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['filter-fixture'], new Model())
  registerWorldbookFileTools(ctx.tools, {
    listFiles: async () => ({ files: [{ path: worldbookPath }] }),
    async readByKeyword({ keyword }, { scope }) {
      searchCalls.push({ keyword, owner: runner.activeRequestContext(scope.session.id)?.parentSessionId })
      return { status: 'found', id: 'shaolin', title: keyword, text: '少林门规原文' }
    },
    async searchFiles({ query }, { scope }) {
      searchCalls.push({ query, owner: runner.activeRequestContext(scope.session.id)?.parentSessionId })
      return [{ id: 'shaolin', title: '少林', line: 3, text: '少林门规' }]
    }
  })
  ctx.tools.register({
    name: 'read', description: 'Fixture file reader',
    parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      assert.equal(args.file_path, worldbookPath)
      return readFile(worldbookPath, 'utf8')
    }
  })
  for (const name of ['skill', 'tavern_read_skill_reference', 'web_search']) ctx.tools.register({
    name, description: 'Fixture tool', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => 'fixture'
  })
  const selection = { provider: 'filter-fixture', model: 'scripted' }
  parent = await ctx.agents.create({ sessionId: 'parent', agentOptions: selection })
  let pluginAvailable = false, pluginLoaded = false
  const pluginCalls = []
  const pluginTool = { name: 'plugin_fixture_sync', description: 'Fixture settlement tool', parameters: { type: 'object', properties: {} } }
  const settlementItems = createSettlementItems({ plugins: () => pluginLoaded ? {
    tools: () => pluginAvailable ? [pluginTool] : [],
    sections: async () => [],
    calls: ({ gameId }) => async name => { pluginCalls.push([gameId, name]); return '{"ok":true}' }
  } : null })
  let duringDispose, afterFinished
  const agents = Object.create(ctx.agents)
  Object.defineProperty(agents, 'create', { value: async (...args) => {
    const handle = await ctx.agents.create(...args)
    const hook = duringDispose
    if (!hook) return handle
    duringDispose = undefined
    return { agent: handle.agent, async dispose() {
      await handle.dispose()
      await hook()
    } }
  } })
  const makeRunner = () => createBackgroundAgentRunner({ agents, backgroundTools: [CANDIDATE_SUBMIT_TOOL, SCRIPT_READ_TOOL, SCRIPT_POINT_TOOL,
    { name: 'mvu_submit_update', description: 'mvu_submit_update', parameters: { type: 'object' } }],
    sharedTools: [{ tool: HISTORY_RECALL_TOOL, execute: async () => 'fixture history' }],
    settlementItems: () => settlementItems,
    resolveWorldbookSkills: async () => true,
    resolveWebSearch: async () => allowSearch,
    resolveCurrentWorldbook: async input => { worldbookProjections.push(input.task); return worldbook },
    resolveForegroundWorldbookReads: async input => input.task === 'settlement' ? '【前台本轮完整查阅的世界书资料】\n少林门规只读快照' : '',
    resolveStablePrefix: async () => '固定背景：雨夜旅店', flushSession: session => ctx.sessions.flush(session),
    onRunFinished: event => { finishedRuns.push(event); afterFinished?.(event) } })
  runner = makeRunner()
  const run = persistentSessionId => runner.run({ sessionId: 'parent', task: 'settlement', persistent: true, selection,
    persistentSessionId, messages: [], tools: [] })
  const first = await run()
  const second = await run(first.traceSessionId)
  assert.equal(second.traceSessionId, first.traceSessionId)
  assert.doesNotMatch(JSON.stringify(requests), /少林门规只读快照/)
  assert.equal(requests[1].system, requests[0].system)
  assert.deepEqual(requests[1].tools, requests[0].tools)
  assert.match(requests[0].system, /常驻：旅店规矩/)
  await ctx.sessions.flush(runner.requestSession(first.traceSessionId))
  await runner.dispose()
  runner = makeRunner()
  const third = await run(first.traceSessionId)
  assert.equal(third.traceSessionId, first.traceSessionId)
  assert.equal(requests[2].system, requests[1].system)
  assert.deepEqual(requests[2].tools, requests[1].tools)
  assert.deepEqual(worldbookProjections, ['settlement', 'settlement', 'settlement'])
  const currentText = request => request.messages.filter(m => m.role === 'user').at(-1).content.map(b => b.text || '').join('')
  const normalized = request => request.messages.filter(m => m.content?.length).map(({role,content}) => ({role,content}))
  // Exercise script-window references through the same native append pipeline.
  const planner = createContextPlanner({ prompt: () => '' })
  const plan = await planner.plan({ purpose: 'candidate', chat: {}, card: {}, scriptWindow: {
    total: 3, cursor: 0, chunks: [{ text: 'script-body-'.repeat(2000) }, { text: '第二段的原文。' }]
  } })
  const candidateInput = { sessionId: 'parent', task: 'candidate', persistent: true, selection,
    persistentSessionId: first.traceSessionId, messages: [], tools: [SCRIPT_READ_TOOL, SCRIPT_POINT_TOOL, CANDIDATE_SUBMIT_TOOL],
    turnContext: '当前指导\n\n' + plan.dynamicText,
    candidateScriptWindow: plan.candidateScriptWindow }
  await runner.run(candidateInput)
  await ctx.sessions.flush(runner.requestSession(first.traceSessionId))
  await runner.dispose()
  runner = makeRunner()
  await runner.run(candidateInput)
  await runner.run(candidateInput)
  const scriptFirst = requests.at(-3), scriptSecond = requests.at(-2), scriptThird = requests.at(-1)
  for (const request of requests) {
    const names = request.tools.map(tool => tool.name)
    assert.ok(names.includes('query_lorebook'))
    for (const name of ['posture_submit', 'read', 'list_lorebook', 'grep_lorebook', 'read_lorebook', 'mvu_submit_update', 'ledger_submit', 'character_design_read']) {
      assert.ok(!names.includes(name), name + ' must stay out of unrelated tasks')
    }
  }
  assert.deepEqual(scriptFirst.tools.map(tool => tool.name).sort(), ['candidate_submit_choices', 'query_lorebook', 'tavern_point_script', 'tavern_read_script', 'tavern_recall_history'])
  assert.ok(!requests[0].tools.some(tool => tool.name === SCRIPT_POINT_TOOL.name))
  assert.match(currentText(scriptFirst), /<script_reference>\n共 3 段\n第 1 段\nscript-body-[\s\S]+?\n\n第 2 段\n第二段的原文。\n<\/script_reference>/)
  assert.doesNotMatch(currentText(scriptSecond), /script-body-/)
  assert.match(currentText(scriptSecond), /<script_reference>\n共 3 段\n沿用上次给出的第 1、2 段。若原文已省略，可按段号重读。\n<\/script_reference>/)
  assert.doesNotMatch(currentText(scriptFirst) + currentText(scriptSecond), /script_version|剧本窗口版本|tavern_read_script/)
  assert.deepEqual(normalized(scriptThird).slice(0, normalized(scriptSecond).length), normalized(scriptSecond))
  assert.deepEqual(normalized(scriptSecond).slice(0, normalized(scriptFirst).length), normalized(scriptFirst))
  assert.equal(scriptSecond.system, scriptFirst.system)
  assert.deepEqual(scriptSecond.tools, scriptFirst.tools)
  assert.equal(scriptThird.system, scriptSecond.system)
  assert.deepEqual(scriptThird.tools, scriptSecond.tools)
  assert.ok(Buffer.byteLength(currentText(scriptSecond)) < 1200)
  console.log('script-window task bytes:', Buffer.byteLength(currentText(scriptFirst)), Buffer.byteLength(currentText(scriptSecond)))
  pointScript = true
  const points = []
  await runner.run({ ...candidateInput, onToolCall: async call => {
    points.push(call)
    return '候选提交后从第 3 段续写。'
  } })
  assert.deepEqual(points, [{ name: SCRIPT_POINT_TOOL.name, arguments: { position: 3 } }])
  const choices = {
    ...candidateInput, system: 'Submit one candidate following the story.', candidateScriptWindow: undefined, tools: [CANDIDATE_SUBMIT_TOOL],
    turnContext: '门仍关着',
    messages: [{ role: 'assistant', content: [{ type: 'text', text: '旅人在钟楼里听雨。' }] }]
  }
  await runner.run({ ...choices, candidateRequest: { text: 'First request', guideText: '展现沉默的压力' } })
  await runner.run({ ...choices, candidateRequest: { text: 'Regenerate', guideText: '用简短对白推进', guidance: '弟弟已经登场' } })
  assert.deepEqual(requests.at(-1).tools.map(tool => tool.name).sort(), ['candidate_submit_choices', 'query_lorebook', 'tavern_recall_history'])
  const regenerated = currentText(requests.at(-1))
  assert.match(regenerated, /<recent_task>\nTask type: choice generation\n\[Story\]\n旅人在钟楼里听雨。\n<\/recent_task>/)
  assert.match(regenerated, /<candidate_directions>[\s\S]*用简短对白推进[\s\S]*<regeneration_guidance>\n弟弟已经登场/)
  assert.doesNotMatch(regenerated, /展现沉默的压力/)
  for (const task of ['settlement', 'candidate', 'character-design']) {
    searchPhase = 0
    directLookup = task === 'settlement'
    designLookup = task === 'character-design'
    const trace = await runner.run({ sessionId: 'parent', task, selection,
      ...(designLookup ? { operationId: 'manual-design', system: '独立人物设计指引',
        tools: [CHARACTER_DESIGN_READ_TOOL, CHARACTER_DESIGN_REUSE_TOOL, CHARACTER_DESIGN_SAVE_TOOL],
        onToolCall: async ({ name }) => { assert.equal(name, 'character_design_read'); return '档案只供本次设计' } }
        : { persistent: true, persistentSessionId: first.traceSessionId, tools: [] }),
      messages: [{ role: 'user', content: [{ type: 'text', text: '读取少林资料' }] }] })
    if (designLookup) {
      assert.notEqual(trace.traceSessionId, first.traceSessionId)
      assert.match(currentText(requests.at(-1)), /独立人物设计指引/)
      assert.deepEqual(requests.at(-1).tools.map(tool => tool.name).sort(), ['character_design_read', 'character_design_reuse', 'character_design_save', 'query_lorebook'])
      assert.match(JSON.stringify(requests.at(-1).messages), /档案只供本次设计/)
      assert.doesNotMatch(JSON.stringify(requests.at(-1).messages), /展现沉默的压力|用简短对白推进/)
    }
    assert.equal(searchPhase, designLookup ? 4 : directLookup ? 2 : 3)
    assert.match(JSON.stringify(requests.at(-1).messages), /少林门规原文/)
    if (directLookup) {
      const event = sessionEvents(runner.requestSession(first.traceSessionId)).findLast(event => event.type === 'tool/result')
      assert.deepEqual(event.data.meta?.worldbookRead, { id: 'shaolin', title: '少林' })
    }
  }
  assert.deepEqual(searchCalls, [
    { keyword: '少林', owner: 'parent' },
    ...Array.from({ length: 2 }, () => [{ query: '少林', owner: 'parent' }, { keyword: '少林', owner: 'parent' }]).flat()
  ])
  searchPhase = null
  assert.ok(!requests[0].tools.some(tool => tool.name === pluginTool.name))
  for (const [loaded, enabled] of [[true, true], [true, false], [false, false], [true, true]]) {
    pluginLoaded = loaded
    pluginAvailable = enabled
    callPlugin = enabled
    const requestIndex = requests.length
    assert.equal((await run(first.traceSessionId)).traceSessionId, first.traceSessionId)
    const request = requests[requestIndex]
    assert.equal(currentText(request).includes('Plugin tools available this turn: ' + pluginTool.name), enabled)
    assert.equal(request.tools.some(tool => tool.name === pluginTool.name), enabled)
    assert.doesNotMatch(JSON.stringify(request), /独立人物设计指引|character_design_|档案只供本次设计/)
  }
  assert.deepEqual(pluginCalls, [['parent', pluginTool.name], ['parent', pluginTool.name]])
  const descriptors = sessionEvents(runner.requestSession(first.traceSessionId)).filter(event => event.type === 'subagent/descriptor')
  assert.equal(descriptors.length, 1)
  assert.equal(descriptors[0].data.label, '酒馆后台 Agent')
  assert.equal(descriptors[0].data.mode, 'continuable')

  // Runtime snapshots change in the task history while the system prefix stays reusable.
  const staticPrefix = worldbook.prefixContext
  const project = snapshots => ({ staticPrefix, snapshots, prefixContext: [staticPrefix, snapshots].filter(Boolean).join('\n\n') })
  worldbook = project('<status_current_variables>门已锁</status_current_variables>')
  await run(first.traceSessionId)
  const locked = requests.at(-1)
  assert.match(currentText(locked), /<lorebook_current_snapshot>[\s\S]*门已锁/)
  assert.doesNotMatch(locked.system, /status_current_variables/)
  worldbook = project('<status_current_variables>门已开</status_current_variables>')
  await run(first.traceSessionId)
  const opened = requests.at(-1)
  assert.equal(opened.system, locked.system)
  assert.match(currentText(opened), /<lorebook_current_snapshot>[\s\S]*门已开/)
  assert.doesNotMatch(currentText(opened), /门已锁/)
  await run(first.traceSessionId)
  const unchanged = requests.at(-1)
  assert.doesNotMatch(currentText(unchanged), /门已开|<lorebook_(?:current_snapshot|snapshot_reference)>/)
  assert.match(JSON.stringify(unchanged.messages.slice(0, -1)), /门已开/)
  worldbook = project('')
  await run(first.traceSessionId)
  const cleared = requests.at(-1)
  assert.equal(cleared.system, locked.system)
  assert.match(currentText(cleared), /<lorebook_current_snapshot>[\s\S]*There is no current dynamic lorebook snapshot/)
  assert.match(JSON.stringify(cleared.messages.slice(0, -1)), /门已开/)
  await run(first.traceSessionId)
  assert.doesNotMatch(currentText(requests.at(-1)), /<lorebook_(?:current_snapshot|snapshot_reference)>|There is no current dynamic lorebook snapshot/)

  // A plugin's private prompt can request the game's web tool independently of the shared catalog.
  for (const [requested, enabled] of [[true, false], [false, true], [true, true]]) {
    allowSearch = enabled
    callSearch = requested && enabled
    const before = requests.length
    await runner.run({ task: 'plugin', sessionId: 'parent', ownPrefix: true, selection, system: '镜头规划',
      taskText: '查证有轨电车的外观', tools: [pluginTool], inheritWebSearch: requested, maxToolCalls: 3 })
    const names = requests[before].tools.map(tool => tool.name).sort()
    assert.deepEqual(names, requested && enabled ? [pluginTool.name, 'web_search'] : [pluginTool.name])
    if (requested && enabled) {
      assert.equal(requests.length, before + 2)
      assert.ok(requests.at(-1).messages.some(message => message.role === 'tool' && JSON.stringify(message.content).includes('fixture')))
    }
  }

  const chat = { id: 'forum-chat', mode: 'story', _storageRevision: 1, timeline: { branchId: 'before' }, messages: [
    { role: 'assistant', turn: 1, text: '共同开场。' },
    { role: 'user', text: '侦探指令只给主持人' },
    { role: 'assistant', turn: 2, sourceText: '未展示的案情', projectionText: '铜铃响了。' }
  ] }
  let beforeHeaderRead
  const { pluginApi } = createPluginApiBridge({
    ctx: { get: name => name === 'loader' ? { locate: () => 'native-fixture' } : ctx.get(name) },
    dataRoot: root, backgroundTools: [], presetLibrary: {}, playWorldbooks: {},
    cardPlugins: { scope: async () => new Map() }, pluginData: { readSettings: async () => ({}), readModeAgent: async () => '', writeModeAgent: async () => {} },
    pluginTurns: {
      resolveGame: async id => ({ chatId: chat.id, sessionId: id }),
      readTurnState: async id => ({ sessionId: id, turn: chat.messages.at(-1).turn, key: 'v' + chat.messages.at(-1).turn, settled: true })
    },
    historyRecall: createHistoryRecall(), sessionStateForSession: async () => chat,
    async chatHeaderForSession() {
      const hook = beforeHeaderRead
      beforeHeaderRead = undefined
      if (hook) await hook()
      return chat
    },
    chatSliceForSession: async (_id, indices) => ({ chat: { ...chat, messages: indices.map(index => chat.messages[index]) } }),
    pluginTurnRegexScripts: async () => [], agentRegistry: new Map(), taskStateReader: { forSession: async () => null },
    getStoryContext: () => { throw new Error('独立任务不需要加载游玩上下文') }, backgroundAgentRunner: runner,
  })
  const tavern = Object.assign(Object.create(pluginApi.service), { ctx: { fiber: { name: 'fixture-forum' } } })
  const resident = tavern.member({ name: 'reader', system: '你是常驻读者。' })
  t.after(resident)
  const conversation = { gameId: 'parent', taskName: 'resident-forum', turn: 2, member: 'reader', history: 'conversation', selection, prompt: '常驻会话开场。' }
  const initialResident = await tavern.runTask(conversation)
  const runForum = async (options = {}) => {
    const { turn, textVersion } = await tavern.getTurnState({ gameId: 'parent' })
    return tavern.runTask({ gameId: 'parent', taskName: 'forum', turn, selection, system: '你是追更读者。', prompt: '翻查这一轮。',
      historyRecall: { turn, textVersion, source: 'published' }, ...options })
  }
  const before = requests.length
  for (const history of [undefined, 'current-task', 'conversation']) {
    await assert.rejects(runForum({ member: 'reader', system: undefined, history }), { code: 'TAVERN_PLUGIN_INVALID' })
  }
  await assert.rejects(runForum({ member: 'reader', system: undefined, history: 'conversation', ephemeral: true }), { code: 'TAVERN_PLUGIN_INVALID' })
  assert.equal(requests.length, before)
  forumLookup = true
  const successful = await runForum()
  const forumRequests = requests.slice(before)
  assert.equal(forumRequests.length, 2)
  assert.deepEqual(forumRequests[0].tools.map(tool => tool.name), [HISTORY_RECALL_TOOL.name])
  assert.match(forumRequests[0].system, /你是追更读者/)
  assert.match(JSON.stringify(forumRequests[1].messages.filter(message => message.role === 'tool')), /铜铃响了/)
  assert.doesNotMatch(JSON.stringify(forumRequests), /固定背景|雨夜旅店|常驻：旅店规矩|少林门规|侦探指令|未展示的案情/)
  assert.equal(runner.requestSession(successful.traceSessionId), null)
  assert.equal(finishedRuns.at(-1).status, 'completed')

  forumLookup = true
  changeWhileAnswering = () => {
    chat.messages.length = 1
    chat.timeline.branchId = 'after-rollback'
    chat._storageRevision++
  }
  const progress = []
  await assert.rejects(runForum({ onProgress: event => progress.push(event.type) }), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
  assert.equal(finishedRuns.at(-1).status, 'failed')
  assert.deepEqual(progress, ['session'])
  const staleTrace = requests.at(-1).sessionId
  assert.notEqual(staleTrace, initialResident.traceSessionId)
  assert.equal(runner.requestSession(staleTrace), null)

  const afterRollback = requests.length
  const nextResident = await tavern.runTask({ ...conversation, prompt: '继续常驻会话。' })
  assert.equal(nextResident.traceSessionId, initialResident.traceSessionId)
  assert.match(JSON.stringify(requests.at(-1)), /常驻会话开场/)
  chat.messages.push({ role: 'assistant', turn: 2, text: '换线后银铃响了。' })
  chat._storageRevision++
  forumLookup = true
  await runForum()
  assert.match(JSON.stringify(requests.at(-1).messages.filter(message => message.role === 'tool')), /换线后银铃响了/)
  assert.doesNotMatch(JSON.stringify(requests.slice(afterRollback)), /铜铃响了/)

  const disposing = Promise.withResolvers(), released = Promise.withResolvers()
  duringDispose = async () => { disposing.resolve(); await released.promise }
  const beforeDispose = finishedRuns.length
  const staleDuringDispose = assert.rejects(runForum(), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
  await disposing.promise
  try {
    assert.equal(finishedRuns.length, beforeDispose, '一次性会话清理期间尚未发布终态')
    chat.messages.length = 1
    chat.timeline.branchId = 'rollback-during-disposal'
    chat._storageRevision++
  } finally { released.resolve() }
  await staleDuringDispose
  assert.deepEqual(finishedRuns.slice(beforeDispose).map(event => event.status), ['failed'])

  async function rejectAt(installGate, { cancel = false, edit = false, failure } = {}) {
    const entered = Promise.withResolvers(), released = Promise.withResolvers()
    installGate(async () => {
      entered.resolve()
      await released.promise
      if (failure) throw failure
    })
    const controller = new AbortController()
    const reason = new Error('玩家取消论坛任务')
    const before = finishedRuns.length
    const outcome = runForum({ signal: controller.signal }).then(
      result => ({ result }), error => ({ error })
    )
    await entered.promise
    try {
      assert.equal(finishedRuns.length, before)
      if (edit) chat._storageRevision++
      if (cancel) controller.abort(reason)
    } finally { released.resolve() }
    const { error } = await outcome
    assert.deepEqual(finishedRuns.slice(before).map(event => event.status), [cancel ? 'cancelled' : 'failed'])
    assert.equal(error, cancel ? reason : failure, '公开调用应保留造成终态的原始原因')
  }
  const atDisposal = hook => { duringDispose = hook }
  const atValidation = hook => { duringDispose = () => { beforeHeaderRead = hook } }
  await rejectAt(atDisposal, { cancel: true, edit: true })
  await rejectAt(atDisposal, { cancel: true })
  await rejectAt(atValidation, { cancel: true, edit: true })
  await rejectAt(atValidation, { cancel: true })
  await rejectAt(atValidation, { failure: new Error('读取剧情存档失败') })
  await rejectAt(hook => { beforeAnswer = hook }, { cancel: true, edit: true })

  // An event subscriber may change the story before runTask's promise resumes.
  // Completion and the returned result refer to the same pre-notification decision.
  const afterCommit = new AbortController()
  afterFinished = () => { queueMicrotask(() => { chat._storageRevision++; afterCommit.abort() }) }
  const accepted = await runForum({ signal: afterCommit.signal })
  afterFinished = undefined
  assert.equal(afterCommit.signal.aborted, true)
  assert.equal(accepted.text, '结算完成')
  assert.equal(finishedRuns.at(-1).status, 'completed')
})
