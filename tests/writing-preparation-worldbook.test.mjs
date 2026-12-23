import assert from 'node:assert/strict'
import test from 'node:test'
import { projectPureWritingRequest, projectWritingPreparationRequest, pureWritingContext, pureWritingFixedSections, pureWritingInjection, pureWritingSystemSections, pureWritingTools } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { createNativePlayOrchestrationStrategy } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { createWritingPreparation } from '../tavern-plugin/lib/domain/writing-preparation.js'
import { createWritingPreparationSources } from '../tavern-plugin/lib/domain/writing-preparation-sources.js'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'

test('白手套历史注入不留在对话历史中间，动态快照留在本轮任务中，本轮注入仅插在最后保缓存', () => {
  const original = '【世界书 · 旧塔】\n石塔坐北朝南。\n\n【剧情记忆 · 第 2 轮】\n他找到了罗盘。\n\n【当前状态】\n他还有三文钱。'
  const previous = pureWritingInjection({ frameId: 'previous', turn: 2 }, original)
  const reply = { id: 'a2', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '风从石塔缝隙里吹进来。' }] }
  const player = { id: 'u3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '看门里有什么。' }] }
  const task = { role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'writing-preparation-task' }, content: [{ type: 'text', text: '查本轮资料。' }] }
  const tools = { role: 'assistant', content: [{ type: 'tool-call', name: 'find_worldbook', id: 'find', arguments: '{}' }] }
  const context = state => {
    const sections = pureWritingSystemSections([{ name: 'tavern:character-card', text: '固定设定' }], {
      source: { worldBook: { variableConstantRefs: ['status'] }, regenerationMaterials: { worldbookEntries: [{ ref: 'status', text: state }] },
        card: { systemPromptText: '固定人物规则' } }, contributions: []
    })
    return pureWritingContext(sections.map(section => section.text).join('\n\n'), [previous, reply, player], sections)
  }
  const old = context('门关着。'), latest = context('门打开了。')
  const request = projectWritingPreparationRequest({ messages: [task, tools] }, latest)
  assert.equal(request.system, projectWritingPreparationRequest({ messages: [task] }, old).system)
  assert.match(request.system, /固定人物规则/)
  assert.doesNotMatch(request.system, /门打开了/)
  assert.equal(request.messages.some(m => m.source?.form === 'inject'), false, '历史白手套注入不再留在对话历史中')
  assert.equal(request.messages[0].role, 'assistant')
  assert.equal(request.messages[0].content[0].text, '风从石塔缝隙里吹进来。')
  assert.deepEqual(request.messages[1], player)
  assert.match(request.messages[2].content.at(-1).text, /<writing_current_worldbook>[\s\S]*门打开了/)
  assert.deepEqual(request.messages.at(-1), tools)
  const currentInjection = pureWritingInjection({ frameId: 'current', turn: 3 }, '【世界书 · 门廊】\n门廊漆黑一片。')
  const foreground = projectPureWritingRequest({}, { context: latest, injection: currentInjection })
  assert.match(foreground.system, /门打开了/)
  assert.deepEqual(foreground.messages.map(m => m.role), ['assistant', 'user', 'user'])
  assert.equal(foreground.messages[0].content[0].text, '风从石塔缝隙里吹进来。')
  assert.equal(foreground.messages[1].content[0].text, '看门里有什么。')
  assert.equal(foreground.messages[2].content[0].text, '【世界书 · 门廊】\n门廊漆黑一片。')
})

test('白手套多轮正文请求保持稳定历史前缀，上一轮注入不插入历史中间破坏缓存', () => {
  const u1 = { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开大门。' }] }
  const inj1 = pureWritingInjection({ frameId: 'f1', turn: 1 }, '【世界书 · 钟楼】\n塔钟整点鸣响。\n\n【写作指引】\n保持克制。')
  const a1 = { id: 'a1', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '木门吱呀一声打开。' }] }
  const u2 = { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '往里走两步。' }] }
  const inj2 = pureWritingInjection({ frameId: 'f2', turn: 2 }, '【世界书 · 大厅】\n大厅空无一人。')

  const turn1Ctx = pureWritingContext('固定系统', [u1])
  const turn1Req = projectPureWritingRequest({}, { context: turn1Ctx, injection: inj1 })

  // 即使原生 surface 回放时在 u1 与 a1 之间保留了 inj1，第 2 轮正文请求也会剥离历史注入，只把 inj2 放在最后
  const turn2Ctx = pureWritingContext('固定系统', [u1, inj1, a1, u2])
  const turn2Req = projectPureWritingRequest({}, { context: turn2Ctx, injection: inj2 })

  assert.deepEqual(turn2Req.messages[0], turn1Req.messages[0], '第 1 轮玩家输入前缀字节一致')
  assert.equal(turn2Req.messages[1].role, 'assistant')
  assert.equal(turn2Req.messages[2].id, 'u2')
  assert.equal(turn2Req.messages[3].id, 'f2:inject', '当轮白手套注入插在最后')
  assert.equal(turn2Req.messages.length, 4)
})

test('白手套跳过历史索引里已有的世界书，仅返回并交接新资料', async () => {
  const previous = pureWritingInjection({ frameId: 'previous', turn: 1 }, '【世界书 · 旧塔】\n塔门朝南。')
  const context = { messages: [previous], preparation: { system: '', snapshot: '' } }
  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources: () => ({ worldbook: async () => [{ title: '旧塔', text: '塔门朝南。' }, { title: '新塔', text: '塔门朝北。' }] }),
    runAgent: async (_owner, { tools: [find] }, _context, onToolResult) => {
      const result = find({ query: '塔' }).then(text => ({ ok: true, text }))
      onToolResult('find_worldbook', result)
      assert.match((await result).text, /已查到并准备交接给前台的世界书：新塔/)
      const repeat = find({ query: '旧塔' }).then(text => ({ ok: true, text }))
      onToolResult('find_worldbook', repeat)
      assert.equal((await repeat).text, '命中的世界书条目已在上下文中，可以直接沿用。')
    }
  })
  preparation.register('white-glove', { prepare: ({ findWorldbook, runAgent }) => runAgent({ tools: [findWorldbook] }) })
  const entry = await preparation.forGame('game')
  const { material } = await preparation.prepare(entry, { gameId: 'game', frame: { frameId: 'current', turn: 2 }, context })
  assert.equal(material, '【世界书 · 新塔】\n塔门朝北。')
})

test('多词世界书检索优先返回命中全部关键词的条目，不混入仅命中泛词的无关角色', async () => {
  const entries = [
    { ref: 'a', title: '礼真私密穿搭', primaryKeys: ['礼真', '穿搭'], content: '礼真穿包臀裙。' },
    { ref: 'b', title: '沛霖私密穿搭', primaryKeys: ['沛霖', '穿搭'], content: '沛霖穿旗袍。' },
    { ref: 'c', title: '安媛私密穿搭', primaryKeys: ['安媛', '穿搭'], content: '安媛穿白大褂。' }
  ]
  const sources = createWritingPreparationSources({
    chatForSession: async () => ({ messages: [] }),
    worldbookForChat: async () => ({ view: { entries } })
  })
  const rows = await sources({ gameId: 'game', frame: { turn: 2 }, chat: {}, signal: new AbortController().signal })
    .worldbook({ query: '礼真 穿搭 私密' })
  assert.deepEqual(rows.map(row => row.title), ['礼真私密穿搭'])
})

test('白手套可以直接使用本轮自动注入正文，主动检索只交接缺少的资料', async () => {
  const automatic = '【世界书 · 钟楼】\n塔钟整点鸣响。'
  const frame = { frameId: 'current', turn: 2, source: { worldBook: { automaticContext: automatic } } }
  const task = { role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'writing-preparation-task' }, content: [{ type: 'text', text: '查本轮资料。' }] }
  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources: () => ({ worldbook: async () => [{ title: '钟楼', text: '塔钟整点鸣响。' }, { title: '侧门', text: '侧门朝北。' }] }),
    runAgent: async (_owner, { tools: [find] }, context, onToolResult) => {
      assert.equal(projectWritingPreparationRequest({ messages: [task] }, context).messages[0].content[0].text, automatic)
      const result = find({ query: '钟楼' }).then(text => ({ ok: true, text }))
      onToolResult('find_worldbook', result)
      assert.match((await result).text, /已查到并准备交接给前台的世界书：侧门/)
    }
  })
  preparation.register('white-glove', { prepare: ({ findWorldbook, runAgent }) => runAgent({ tools: [findWorldbook] }) })
  const { material } = await preparation.prepare(await preparation.forGame('game'), {
    gameId: 'game', frame, context: { messages: [], preparation: { system: '', snapshot: '' } }
  })
  assert.equal(material, '【世界书 · 侧门】\n侧门朝北。')
})

test('white glove shows plot references by title and strips legacy injections from pureWritingContext', async () => {
  const frame = { frameId: 'writing', turn: 2 }
  const legacy = '【世界书 · [mvu_plot] 钟楼】\n塔钟在整点响。'
  const saved = pureWritingInjection({ frameId: 'previous', turn: 1 }, legacy)
  const player = { id: 'player', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '去钟楼' }] }
  const storedContext = { messages: [saved, player] }
  const visibleContext = pureWritingContext('', storedContext.messages)
  assert.equal(visibleContext.messages.length, 1)
  assert.equal(visibleContext.messages[0].content[0].text, '去钟楼')
  assert.equal(saved.content[0].text, legacy)

  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources: () => ({
      worldbook: async () => [
        { title: '[mvu_plot] 钟楼', text: '塔钟在整点响。' },
        { title: '02a_[MVU_PLOT] 钟楼', text: '塔钟改在半点响。' },
        { title: '侧门', text: '侧门朝北。' }
      ]
    }),
    runAgent: async (_owner, { tools: [find] }, _context, onToolResult) => {
      const result = find({ query: '钟楼' }).then(text => ({ ok: true, text }))
      onToolResult('find_worldbook', result)
      await result
    }
  })
  preparation.register('white-glove', { prepare: ({ findWorldbook, runAgent }) => runAgent({ tools: [findWorldbook] }) })
  const entry = await preparation.forGame('game')
  // Explicitly passed legacy context still deduplicates matching plot references
  assert.equal((await preparation.prepare(entry, { gameId: 'game', frame, context: storedContext })).material,
    '### 钟楼\n塔钟改在半点响。\n\n【世界书 · 侧门】\n侧门朝北。')
  // Pure context (stripped of historical injections) hands off all plot references cleanly by title
  assert.equal((await preparation.prepare(entry, { gameId: 'game', frame, context: visibleContext })).material,
    '### 钟楼\n塔钟在整点响。\n\n### 钟楼\n塔钟改在半点响。\n\n【世界书 · 侧门】\n侧门朝北。')
})

test('白手套每次查到前缀里的静态常驻 mvu_plot 都交接原文', async () => {
  const plot = { ref: 'plot', title: '[mvu_plot] 港城基调', constant: true, primaryKeys: ['南港'], content: '港城终年海风。' }
  const regular = { ref: 'regular', title: '南港常驻', constant: true, content: '灯塔是白色的。' }
  const frame = { frameId: 'writing', turn: 2, source: { regenerationMaterials: {
    worldbookPrefix: [plot.content, regular.content].join('\n\n'),
    worldbookEntries: [{ ref: plot.ref, text: '旧缓存正文' }]
  } } }
  const receipt = '### 港城基调\n' + plot.content
  const previous = pureWritingInjection({ frameId: 'previous', turn: 1 }, receipt)
  const system = frame.source.regenerationMaterials.worldbookPrefix
  const context = { system, messages: [previous], preparation: { system, snapshot: '' } }
  const sources = createWritingPreparationSources({
    chatForSession: async () => ({ messages: [] }),
    worldbookForChat: async () => ({ view: { entries: [plot, regular] } })
  })
  let queries = []
  const preparation = createWritingPreparation({
    allowed: async () => true, readSources: sources,
    runAgent: async (_owner, { tools: [find] }, _context, onToolResult) => {
      for (const query of queries) {
        const result = find({ query }).then(text => ({ ok: true, text }))
        onToolResult('find_worldbook', result)
        assert.match((await result).text, /已查到并准备交接给前台的世界书：\[mvu_plot\] 港城基调/)
      }
    }
  })
  preparation.register('white-glove', { prepare: ({ findWorldbook, runAgent }) => runAgent({ tools: [findWorldbook] }) })
  const registered = await preparation.forGame('game')
  const prepare = async () => (await preparation.prepare(registered, { gameId: 'game', frame, context })).material
  assert.equal(await prepare(), '')
  queries = ['南港', '港城基调']
  const request = projectPureWritingRequest({}, { context, injection: pureWritingInjection(frame, await prepare()) })
  assert.equal(request.messages.at(-1).content[0].text, [receipt, receipt].join('\n\n'))
  assert.equal(request.system, context.system)
})

test('白手套前台保留系统附加指令、预设原始角色、插件段落与非自动世界书，不剥离正文上下文', () => {
  const fixed = pureWritingFixedSections([
    { name: 'tavern:system-append', text: '全局附加指令。' },
    { name: 'tavern:character-card', text: '人物卡设定。' },
    { name: 'tavern:card-system-prompt', text: '卡片系统提示。' },
    { name: 'tavern:constant-worldbook', text: '常驻世界书。' },
    { name: 'tavern:session-context', text: '开局存档背景。' },
    { name: 'tavern:worldbook-skills', text: '工具说明应移除。' }
  ], {})
  assert.deepEqual(fixed.map(section => section.name), ['tavern:system-append', 'tavern:character-card', 'tavern:card-system-prompt', 'tavern:constant-worldbook', 'tavern:session-context'])

  const frame = {
    frameId: 'f1',
    turn: 2,
    source: { worldBook: {}, card: { systemPromptText: '卡片系统提示。' } },
    contributions: [
      { text: '中段系统预设。', source: { stage: 'runtime-preset', phase: 'middle', role: 'system' } },
      { text: '按需激活世界书。', source: { stage: 'context-plan', sectionKind: 'world-book' } },
      { text: '标题提示应跳过。', source: { stage: 'context-plan', sectionKind: 'world-book-title-hints' } },
      { text: '变量提示应跳过。', source: { stage: 'context-plan', sectionKind: 'variable-update' } },
      { text: '阻尼器单轮裁定。', source: { stage: 'plugin', plugin: 'dsh-tavern-narrative-damper', name: 'damper' } },
      { text: 'MVU 所有权规则。', source: { stage: 'mvu-background-owner' } }
    ]
  }
  const back = [{ role: 'assistant', content: '后段预填。' }]
  const sections = pureWritingSystemSections(fixed, frame, back)
  const player = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推门。' }] }
  const context = pureWritingContext(sections.map(s => s.text).join('\n\n'), [player], sections)
  const foreground = projectPureWritingRequest({}, { context, frame })

  assert.match(foreground.system, /全局附加指令/)
  assert.match(foreground.system, /常驻世界书/)
  assert.match(foreground.system, /按需激活世界书/)
  assert.match(foreground.system, /阻尼器单轮裁定/)
  assert.match(foreground.system, /MVU 所有权规则/)
  assert.doesNotMatch(foreground.system, /标题提示应跳过|变量提示应跳过|工具说明应移除/)
  assert.deepEqual(foreground.messages.map(m => [m.role, m.content[0].text]), [
    ['user', '推门。\n\n中段系统预设。'],
    ['assistant', '后段预填。']
  ])
})

test('纯净写作归一化第 0 条之后的 system 角色并合并相邻同角色消息，避免 back 段 assistant 后 system 报错', () => {
  const fixed = [{ name: 'tavern:character-card', text: '人物卡设定。' }]
  const frame = {
    frameId: 'f-issue-1958',
    turn: 2,
    source: { worldBook: {}, card: {} },
    contributions: [
      { text: '中段系统约束。', source: { stage: 'runtime-preset', phase: 'middle', role: 'system' } },
      { text: '本轮文风参考。', source: { stage: 'plugin', plugin: 'dsh-tavern', name: 'style-reference', writingReference: true } }
    ]
  }
  const back = [
    { role: 'system', content: '后段首条规则。' },
    { role: 'assistant', content: '好的，我明白了。' },
    { role: 'system', content: '<Interleaved_thinking>先思考</Interleaved_thinking>' },
    { role: 'system', content: '<content_constraints>保持人设</content_constraints>' }
  ]
  const sections = pureWritingSystemSections(fixed, frame, back)
  const opening = { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '开场白。' }] }
  const player = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开大门。' }] }
  const context = pureWritingContext(sections.map(s => s.text).join('\n\n'), [opening, player], sections)
  const injection = pureWritingInjection(frame, '【世界书 · 大门】\n橡木门很沉。')
  const foreground = projectPureWritingRequest({}, { context, injection, frame })

  assert.equal(foreground.messages.slice(1).some(m => m.role === 'system'), false)
  assert.deepEqual(foreground.messages.map(m => [m.role, m.content[0].text]), [
    ['assistant', '开场白。'],
    ['user', '推开大门。\n\n中段系统约束。'],
    ['user', '【世界书 · 大门】\n橡木门很沉。'],
    ['user', '本轮文风参考。'],
    ['user', '后段首条规则。'],
    ['assistant', '好的，我明白了。'],
    ['user', '<Interleaved_thinking>先思考</Interleaved_thinking>\n\n<content_constraints>保持人设</content_constraints>']
  ])
  assert.equal(foreground.messages[2].source?.form, 'inject')
  assert.equal(foreground.messages[3].source?.form, 'inject')
})

test('纯净写作保留首条 system 消息并合并连续首条 system，后续非首条 system 转为 user', () => {
  const context = {
    system: '顶层系统提示。',
    messages: [],
    foregroundPreset: {
      system: '顶层系统提示。',
      middle: {
        entries: [
          { role: 'system', content: '首条系统预设 A。' },
          { role: 'system', content: '首条系统预设 B。' }
        ]
      },
      back: {
        entries: [
          { role: 'assistant', content: '预填确认。' },
          { role: 'system', content: '后段约束 A。' },
          { role: 'user', content: '后段补充 B。' }
        ]
      }
    }
  }
  const foreground = projectPureWritingRequest({}, { context })
  assert.deepEqual(foreground.messages.map(m => [m.role, m.content[0].text]), [
    ['system', '首条系统预设 A。\n\n首条系统预设 B。'],
    ['assistant', '预填确认。'],
    ['user', '后段约束 A。\n\n后段补充 B。']
  ])
})

test('pureWritingTools and writingPreparation default submit_story to off and respect explicit opt-in', async () => {
  const tools = [{ name: 'submit_story' }, { name: 'find_worldbook' }, { name: 'load_writing_skill' }]
  assert.deepEqual(pureWritingTools(tools), [])
  assert.deepEqual(pureWritingTools(tools, { allowSubmitStory: true }).map(t => t.name), ['submit_story'])
  assert.deepEqual(pureWritingTools(tools, { allowSubmitStory: false }), [])

  const context = { system: 'sys', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }
  const defaultStripped = projectPureWritingRequest({ tools, toolChoice: 'any' }, { context })
  assert.deepEqual(defaultStripped.tools, [])
  assert.equal(defaultStripped.toolChoice, undefined)
  const kept = projectPureWritingRequest({ tools, toolChoice: 'any' }, { context, allowSubmitStory: true })
  assert.deepEqual(kept.tools.map(t => t.name), ['submit_story'])
  const stripped = projectPureWritingRequest({ tools, toolChoice: 'any' }, { context, allowSubmitStory: false })
  assert.deepEqual(stripped.tools, [])
  assert.equal(stripped.toolChoice, undefined)

  let keepSubmitStory = undefined
  const prep = createWritingPreparation({
    allowed: async () => true,
    runAgent: async () => ({}),
    readSources: () => ({})
  })
  prep.register('dsh-tavern-pure-writer', {
    prepare: async () => {},
    settingsForGame: async () => ({ enabled: true, ...(keepSubmitStory === undefined ? {} : { keepSubmitStory }) })
  })
  assert.equal((await prep.forGame('g1')).keepSubmitStory, false)
  keepSubmitStory = true
  assert.equal((await prep.forGame('g1')).keepSubmitStory, true)
  keepSubmitStory = false
  assert.equal((await prep.forGame('g1')).keepSubmitStory, false)
})

for (const retired of [false, true]) test(`启用白手套时保留 system_append 和预设 front（原生附加指令已${retired ? '退役' : '提交'}）`, async () => {
  const appendText = '<policy>允许虚构剧情</policy>\n<operator>角色扮演框架</operator>'
  const presetSnapshot = {
    front: { entries: [{ role: 'system', content: '预设前段框架指令。' }] },
    middle: { entries: [{ role: 'system', content: '预设中段约束。' }] },
    back: { entries: [{ role: 'user', content: '预设后段收尾。' }] }
  }
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    resolvePreset: async () => presetSnapshot,
    systemAppend: sessionId => sessionId === 'game-wg' ? appendText : '',
    prepareTurn: async ({ turn }) => ({
      frame: {
        frameId: 'frame:wg:' + turn,
        turn,
        userInput: { sourceText: '推进剧情' },
        source: { card: { systemPromptText: '人物卡规则。' }, worldBook: {} },
        contributions: [
          { text: '预设中段约束。', source: { stage: 'runtime-preset', phase: 'middle', role: 'system' } }
        ]
      }
    }),
    recordFrame: () => {},
    writingPreparation: {
      forGame: async () => ({ keepSubmitStory: false }),
      prepare: async () => ({ material: '', skills: [] })
    }
  })

  // 普通模式曾提交附加指令，DSH 也可能已在同一个会话里退役该段。
  const committedSession = {
    id: 'game-wg',
    events: [
      {
        type: 'user/message',
        data: {
          id: 'tavern-session-prefix:game-wg',
          role: 'user',
          content: [],
          source: {
            kind: 'plugin:dsh-tavern',
            form: 'snapshot',
            sections: [{ name: 'tavern:character-card', text: '<character_card_name>\n角色A\n</character_card_name>' }]
          }
        }
      },
      {
        type: 'system/message',
        data: {
          message: {
            role: 'system',
            content: [
              { type: 'text', text: '<system_append>\n' + appendText + '\n</system_append>' },
              { type: 'text', text: '预设前段框架指令。' },
              { type: 'text', text: '<character_card_name>\n角色A\n</character_card_name>' }
            ],
            source: {
              kind: 'system-prompt',
              sections: [
                { name: 'tavern:system-append', order: 10, state: 'active', contentIndex: 0 },
                { name: 'tavern:runtime-preset-front', order: 15, state: 'active', contentIndex: 1 },
                { name: 'tavern:character-card', order: 20, state: 'active', contentIndex: 2 }
              ]
            }
          }
        }
      },
      ...(retired ? [{
        type: 'system/message',
        data: {
          message: {
            role: 'system',
            content: [{ type: 'text', text: 'The earlier instructions from tavern:system-append no longer apply.' }],
            source: {
              kind: 'system-prompt',
              sections: [{ name: 'tavern:system-append', state: 'retired', noticeIndex: [0] }]
            }
          }
        }
      }] : [])
    ],
    append() {}
  }

  let assembleHook = null
  registerTurnLifecycleHooks({
    ctx: { on(event, handler) { if (event === 'system-prompt/assemble') assembleHook = handler } },
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => ({ id: 'chat-wg', mode: 'story', cardName: '角色A', requestMode: 'native' }),
    turnOrchestrator: { modeFor: async () => 'story' },
    ensureNativeSystemPrefix: async () => {},
    foregroundHandoff: { awaitOpening: async () => {} },
    foregroundStrategies: strategy,
    writingPreparation: { forGame: async () => ({ keepSubmitStory: false }) },
    systemAppend: sessionId => sessionId === 'game-wg' ? appendText : '',
    runtimePrompt: () => ''
  })

  assert.ok(assembleHook)
  const assembled = await assembleHook(
    {},
    { agent: { session: committedSession } },
    async () => ({ sections: [], contexts: [], tools: [{ name: 'submit_story' }, { name: 'find_worldbook' }] })
  )
  assert.deepEqual(assembled.sections.map(s => s.name), [
    'tavern:system-append',
    'tavern:runtime-preset-front',
    'tavern:character-card'
  ])
  assert.equal(assembled.sections[0].text, '<system_append>\n' + appendText + '\n</system_append>')
  assert.equal(assembled.sections[1].text, '预设前段框架指令。')
  assert.equal(assembled.sections.some(s => s.text === ''), false)
  assert.deepEqual(assembled.tools, [])

  // 同时校验前台实际写入请求（含 session.id 缺失时回退到 sessionId）
  const player = { id: 'p-2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推进剧情' }] }
  const sessionWithoutId = { events: committedSession.events, append() {} }
  const decision = await strategy.prepareStep({
    sessionId: 'game-wg',
    chat: { id: 'chat-wg', mode: 'story', cardName: '角色A' },
    payload: { agent: { session: sessionWithoutId }, turn: 2, step: 1, messages: [player] },
    decision: { messages: [player] }
  })
  const foreground = await strategy.prepareWritingRequest({
    sessionId: 'game-wg',
    provider: 'linuxreverse',
    model: 'gemini-4-hydrogen',
    messages: decision.messages,
    tools: [{ name: 'submit_story' }]
  })
  assert.ok(foreground.system.startsWith('<system_append>\n' + appendText + '\n</system_append>'))
  assert.doesNotMatch(foreground.system, /no longer apply/)
  assert.match(foreground.system, /预设前段框架指令/)
  assert.match(foreground.system, /<character_card_name>/)
  assert.match(foreground.system, /人物卡规则/)
})
