import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createStoryEvents } from '../tavern-plugin/lib/domain/story-events.js'
import { apply as applyPlotCompass } from '../tavern-plugin/packages/dsh-tavern-plot-compass/lib/index.js'
import { buildPlotCompassClient } from '../tavern-plugin/packages/dsh-tavern-plot-compass/build.mjs'

function createPluginFiber(pluginName, parentService) {
  const cleanups = []
  const ctx = {
    fiber: { name: pluginName },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    }
  }
  const boundService = Object.create(parentService, {
    ctx: { value: ctx, enumerable: false }
  })
  return {
    ctx: { tavern: boundService, effect: ctx.effect.bind(ctx) },
    dispose() {
      for (const fn of cleanups.splice(0)) fn()
    }
  }
}

test('内置剧情罗盘插件包 client.js 与源码保持同步', async () => {
  const packageRoot = new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/', import.meta.url)
  const res = await buildPlotCompassClient({ check: true, packageRoot })
  assert.equal(res.changed, false)
})

test('剧情罗盘已加载时，本局开关控制状态区和输入框入口', async () => {
  const client = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let enabled = false
  let mod
  const react = {
    useState: initial => [{ ...initial, enabled }, () => {}],
    useEffect() {},
    createElement: (type, props, ...children) => ({ type, props, children }),
  }
  vm.runInNewContext(client, { window: { __ModuleLoader__: {
    load({ factory }) { mod = factory(() => react) },
  } } })
  let panel, status, composer
  mod.apply({ tavernUi: {
    ui: loadWorkbenchUi().UI,
    registerPanel: entry => { panel = entry },
    registerComposerTool: entry => { composer = entry },
    registerStatusSection: entry => { status = entry },
  } })
  assert.equal(panel.title, '剧情罗盘')
  // Render the registered surface and its session-keyed child in this stub.
  const render = element => {
    while (typeof element?.type === 'function') element = element.type(element.props)
    return element
  }
  const renderStatus = () => render(status.render({ gameId: 'g1' }))
  const renderComposer = () => render(composer.render({ sessionId: 'g1' }))
  assert.equal(renderStatus(), null)
  assert.equal(renderComposer(), null)
  enabled = true
  assert.ok(renderStatus())
  assert.ok(renderComposer())
  enabled = false
  assert.equal(renderStatus(), null)
  assert.equal(renderComposer(), null)
})

test('dsh-tavern-plot-compass 通过真实 createTavernPluginApi 接入：段落注入、世界书扫描、归卷事件、模型解析与 RPC 全链路', async () => {
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const publishedStates = []
  const settingsChanges = []
  const settings = { disabled: [], replacements: {}, values: {} }
  const runTaskCalls = []

  let currentTurn = 3
  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gameId => gameId === 'g1' ? { chatId: 'c1', sessionId: 'g1', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: currentTurn, key: `${currentTurn}:0`, text: '雨夜破庙的火光摇曳。' }),
    readPendingTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: currentTurn, key: `${currentTurn}:0`, text: '雨夜破庙的火光摇曳。' }),
    currentKey: async () => `${currentTurn}:0`,
    readTurn: async () => ({ chatId: 'c1', sessionId: 'g1', key: `${currentTurn}:0`, turn: currentTurn, rawText: '雨夜破庙的火光摇曳。', text: '雨夜破庙的火光摇曳。', variables: { trust: 5 } }),
    readHistory: async () => [{ turn: currentTurn, input: '我生起篝火', rawText: '雨夜破庙的火光摇曳。', text: '雨夜破庙的火光摇曳。' }],
    readCard: async () => ({ name: '苏晚', description: '夜行侠客' }),
    readPlayerName: async () => '沈舟',
    backgroundModel: async () => ({ provider: 'bg-prov', model: 'bg-model' }),
    foregroundModel: async () => ({ provider: 'fg-prov', model: 'fg-model', reasoningEffort: 'high' }),
    readPlayMaterial: async () => ({
      posture: '靠坐在神龛旁擦剑',
      guides: ['保持江湖克制感'],
      ledger: { location: '城郊破庙', npcs: [{ name: '苏晚', relation: '同行', condition: '轻伤' }], items: [{ name: '残图', desc: '羊皮卷' }] },
      constantWorldbookText: '[江湖铁律]\n不得背弃同门',
      worldbookEntries: [
        { title: '北岭密道', keys: ['密道'], constant: false, content: '破庙神龛后方暗藏通往北岭的密道入口' }
      ],
      activatedWorldbookTitles: [],
      scriptWindow: null
    }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => structuredClone(settings),
      updateSettings: async (_chatId, update) => { update(settings) }
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: {
      issue: async () => {},
      list: async () => []
    },
    publishState: (gameId, plugin, name) => publishedStates.push({ gameId, plugin, name }),
    settingsChanged: (gameId, plugin) => settingsChanges.push({ gameId, plugin }),
    runTask: async input => {
      runTaskCalls.push(input)
      await input.call('plot_compass_submit', {
        targetScope: 'all',
        playArchetypes: ['奇幻冒险'],
        situationDigest: '雨夜暂歇破庙，神龛后似有异响。',
        shortTerm: [
          { id: 'st-1', tag: '探神龛', title: '挪开神龛查探密道', summary: '顺风声挪动神龛，发现北岭密道。', beats: ['试探神龛底座', '点燃火折入道'] },
          { id: 'st-2', tag: '守庙门', title: '熄火伏击追兵', summary: '借夜雨掩护在庙门设伏。', beats: ['泼灭篝火', '隐入梁上'] }
        ],
        midTerm: [
          { id: 'mt-1', tag: '北岭寻踪', title: '穿密道潜入北岭旧寨', summary: '顺密道绕过封锁直抵旧寨。', milestones: ['走出密道', '潜入旧寨'] },
          { id: 'mt-2', tag: '反客为主', title: '夺取追兵密令反查幕后', summary: '擒下领头追兵逼问买凶之人。', milestones: ['生擒头目', '搜出令牌'] }
        ],
        longTerm: [
          { id: 'lt-1', tag: '重振旧宗', title: '集齐残图重开山门', vision: '查明当年灭门真相，重振山门。', toneGuidance: '风雪夜行中始终有故人剑意回响。' },
          { id: 'lt-2', tag: '笑傲江湖', title: '焚图隐退远走天涯', vision: '不再卷入宗门恩怨，结伴浪迹天涯。', toneGuidance: '江湖风雨之外总有一处灯火可亲的归宿。' }
        ]
      })
      return { text: '', traceSessionId: 'trace-pc-1' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  const plugin = 'dsh-tavern-plot-compass'
  const readOptions = async () => (await pluginApi.gamePlugins('g1')).settings
  const changeOption = (key, value) => pluginApi.setGamePlugin('g1', { setting: { plugin, key, value } })
  assert.deepEqual(await readOptions(), [])
  await assert.rejects(changeOption('maxRoutes', 5), /没有这个插件配置项/)

  // 开启罗盘并切换为跟随前台模型。设置只走插件工作台面板，宿主本局设置不再有罗盘分组。
  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g1', enabled: true })
  assert.deepEqual(await readOptions(), [])
  assert.deepEqual(settingsChanges, [])
  assert.equal(await pluginApi.pluginGameSettings('g1', plugin), null)
  await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g1', maxRoutes: 5 })
  await pluginApi.callHandler('plot-compass:set-model', { gameId: 'g1', model: 'foreground' })

  const genRes = await pluginApi.callHandler('plot-compass:generate', { gameId: 'g1', scope: 'all', wait: true })
  assert.equal(genRes.status, 'done')
  assert.equal(genRes.plotCompass.shortTerm.length, 2)
  assert.equal(genRes.plotCompassTask.traceSessionId, 'trace-pc-1')
  assert.equal(runTaskCalls.length, 1)
  assert.deepEqual(runTaskCalls[0].selection, { provider: 'fg-prov', model: 'fg-model', reasoningEffort: 'high' })
  assert.equal(typeof runTaskCalls[0].acceptWithoutText, 'function')
  assert.equal(runTaskCalls[0].acceptWithoutText(), true)
  assert.match(runTaskCalls[0].prompt, /北岭密道/)

  // 点亮近期与远期路线
  await pluginApi.callHandler('plot-compass:pin', { gameId: 'g1', horizon: 'shortTerm', routeId: 'st-1' })
  await pluginApi.callHandler('plot-compass:pin', { gameId: 'g1', horizon: 'longTerm', routeId: 'lt-1' })

  // 验证默认强牵引（guided）走 position: 'last'，以及 settlementSection / candidateSection / compactionSection / worldbookScanText
  const turnCtx = await pluginApi.turnContext({ gameId: 'g1', turn: 3, target: 'story' })
  assert.equal(turnCtx.length, 1)
  assert.equal(turnCtx[0].position, 'last')
  assert.match(turnCtx[0].text, /强牵引导演指令/)
  assert.match(turnCtx[0].text, /挪开神龛查探密道/)
  assert.match(turnCtx[0].text, /routeTag="探神龛"/)
  assert.match(turnCtx[0].text, /风雪夜行中始终有故人剑意回响/)

  const settleSections = await pluginApi.settlement.sections({ gameId: 'g1', turn: 3 })
  assert.equal(settleSections.length, 1)
  assert.match(settleSections[0].text, /挪开神龛查探密道/)

  // 切换为软铺垫（soft）时自动回落到常规 after 槽位；切换为硬性兑现（strict）时恢复 position: 'last'
  await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g1', strength: 'soft' })
  const softTurnCtx = await pluginApi.turnContext({ gameId: 'g1', turn: 3, target: 'story' })
  assert.equal(softTurnCtx.length, 1)
  assert.equal(softTurnCtx[0].position ?? 'after', 'after')
  assert.match(softTurnCtx[0].text, /软铺垫模式/)

  await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g1', strength: 'strict' })
  const strictTurnCtx = await pluginApi.turnContext({ gameId: 'g1', turn: 3, target: 'story' })
  assert.equal(strictTurnCtx.length, 1)
  assert.equal(strictTurnCtx[0].position, 'last')
  assert.match(strictTurnCtx[0].text, /硬性兑现裁定/)
  assert.match(strictTurnCtx[0].text, /本轮必达目标/)

  const candSections = await pluginApi.candidate.sections({ gameId: 'g1', turn: 3 })
  assert.equal(candSections.length, 1)
  assert.match(candSections[0].text, /探神龛/)
  assert.match(candSections[0].text, /top 2 featured\/actor choices directly trigger/)

  const compNotes = await pluginApi.compactionNotes({ gameId: 'g1' })
  assert.equal(compNotes.length, 1)
  assert.match(compNotes[0].text, /集齐残图重开山门/)

  const scanTexts = await pluginApi.worldbookScanTexts({ gameId: 'g1' })
  assert.equal(scanTexts.length, 1)
  assert.match(scanTexts[0], /挪开神龛查探密道/)

  // 推进轮次并触发上下文归卷事件 context-compacted 自动增量更新
  currentTurn = 5
  storyEvents.emit('context-compacted', { sessionId: 'g1' })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(runTaskCalls.length, 2)

  mounted.dispose()
})

test('剧情罗盘节拍进度链、sceneTrigger、久拖自动加压、未点亮微调指令与仅中期锚定均正确生成', async () => {
  const {
    applyPlotCompassAutoProgress,
    applyPlotCompassPreferences,
    applyPlotCompassStepToggle,
    plotCompassBodyText,
    plotCompassSettlementNote,
    plotCompassWorldbookScanText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  // 1. 未点亮任何路线，但填写了 customDirective 时不再被短路吞掉
  const directiveOnly = applyPlotCompassPreferences({ version: 1 }, { customDirective: '多写雨夜冷寂与拔剑前的心理暗战' })
  const directiveBody = plotCompassBodyText(directiveOnly)
  assert.match(directiveBody, /多写雨夜冷寂与拔剑前的心理暗战/)
  assert.match(plotCompassWorldbookScanText(directiveOnly), /多写雨夜冷寂与拔剑前的心理暗战/)
  assert.match(plotCompassSettlementNote(directiveOnly), /多写雨夜冷寂与拔剑前的心理暗战/)

  // 2. 仅点亮中期路线（未点亮今期）时，自动将 entryHook 提升为本轮推进目标
  const midOnly = readPlotCompass({
    version: 1,
    strength: 'guided',
    midTerm: [{
      id: 'm1',
      tag: '潜入旧寨',
      title: '夜探北岭旧寨',
      summary: '查明旧寨异动根源',
      entryHook: '向苏晚追问残图背面的北岭暗记',
      milestones: [{ text: '辨认暗记', done: false }, { text: '潜入寨门', done: false }]
    }],
    pinned: { shortTerm: null, midTerm: 'm1', longTerm: null }
  })
  assert.match(plotCompassBodyText(midOnly), /【▶ 本轮推进目标〔入线铺垫〕：向苏晚追问残图背面的北岭暗记】/)

  // 3. 今期完整节拍链、sceneTrigger 与连续停滞自动加压（stalledTurns >= 2）
  let compass = readPlotCompass({
    version: 1,
    basedOnTurn: 2,
    lastCheckedTurn: 2,
    strength: 'guided',
    shortTerm: [{
      id: 's1',
      tag: '探神龛',
      title: '挪开神龛查探密道',
      summary: '发现密道入口',
      causalBasis: '神龛底座有新鲜刮痕',
      sceneTrigger: '神龛后忽然漏出一缕夹杂湿土味的冷风吹偏烛火',
      beats: [
        { text: '试探神龛底座', done: true },
        { text: '点燃火折入道', done: false },
        { text: '查看石壁刻字', done: false }
      ]
    }],
    pinned: { shortTerm: 's1', midTerm: null, longTerm: null }
  })

  const initialBody = plotCompassBodyText(compass)
  assert.match(initialBody, /\[✓ 1\.试探神龛底座\] → 【▶ 2\.点燃火折入道（本轮推进目标）】 → \[○ 3\.查看石壁刻字（后续留白）\]/)
  assert.match(initialBody, /备选破冰参考.*冷风吹偏烛火/)
  assert.match(initialBody, /目标锁定与手段开放/)
  assert.doesNotMatch(initialBody, /久拖破局加压/)

  // 第 3、4 轮连续无新节拍完成 -> stalledTurns 升至 2，触发久拖破局加压
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 3 }).compass
  assert.equal(compass.stalledTurns, 1)
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 4 }).compass
  assert.equal(compass.stalledTurns, 2)
  assert.match(plotCompassBodyText(compass), /⚠ 久拖破局加压：节拍「点燃火折入道」已连续 2 轮未达成/)

  // 软铺垫模式下不输出久拖强推压迫语
  const softStalled = applyPlotCompassPreferences(compass, { strength: 'soft' })
  assert.doesNotMatch(plotCompassBodyText(softStalled), /久拖破局加压/)

  // 手动或自动完成第 2 拍后，stalledTurns 清零
  compass = applyPlotCompassStepToggle(compass, { horizon: 'shortTerm', routeId: 's1', stepIndex: 1 })
  assert.equal(compass.stalledTurns, 0)
  assert.doesNotMatch(plotCompassBodyText(compass), /久拖破局加压/)
})

test('剧情罗盘今期节拍按多轮阶段解析、注入正文、核对完成与超时加压', async () => {
  const {
    applyPlotCompassAutoProgress,
    buildPlotCompassProgressPrompt,
    buildPlotCompassSubmitTool,
    collectPendingCompassSteps,
    parsePlotCompassSubmission,
    plotCompassBodyText,
    plotCompassCandidateText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  // 工具 schema：今期节拍必须给出预计轮数、阻力与达成标志；中期里程碑仍是一句转折
  const tool = buildPlotCompassSubmitTool(4)
  const beatsSchema = tool.parameters.properties.shortTerm.items.properties.beats
  assert.equal(beatsSchema.maxItems, 3)
  assert.deepEqual(beatsSchema.items.required, ['text', 'turns', 'friction', 'doneWhen'])
  assert.equal(beatsSchema.items.properties.turns.minimum, 1)
  assert.equal(beatsSchema.items.properties.turns.maximum, 3)
  assert.deepEqual(tool.parameters.properties.midTerm.items.properties.milestones.items.required, ['text'])

  // 解析：保留阶段字段并把轮数截到 1–3；旧式字符串节拍与中期里程碑不带阶段字段
  const parsed = parsePlotCompassSubmission({
    playArchetypes: ['奇幻冒险'],
    situationDigest: '雨夜破庙，追兵将至。',
    shortTerm: [
      {
        id: 's1', tag: '套话', title: '撬开苏晚的口风', summary: '以情报换情报，拿到残图下落。',
        beats: [
          { text: '撬开苏晚对残图去向的口风', turns: 2, friction: '苏晚只肯以情报换情报', doneWhen: '苏晚承认残图在她手里' },
          { text: '抢在追兵前进入密道', turns: 7, friction: '追兵已在庙外林中搜索', doneWhen: '两人进入密道并封住入口', done: false }
        ]
      },
      { id: 's2', tag: '守庙门', title: '熄火伏击追兵', summary: '借夜雨设伏。', beats: ['泼灭篝火'] }
    ],
    midTerm: [
      { id: 'm1', tag: '北岭', title: '北岭寻踪', summary: '直抵旧寨。', milestones: [{ text: '走出密道', turns: 2, friction: '甲', doneWhen: '乙' }] },
      { id: 'm2', tag: '反查', title: '反查幕后', summary: '逼问买凶之人。', milestones: ['生擒头目'] }
    ],
    longTerm: [
      { id: 'l1', tag: '重振', title: '重开山门', vision: '重振山门。' },
      { id: 'l2', tag: '隐退', title: '远走天涯', vision: '浪迹天涯。' }
    ]
  })
  const stages = [
    { text: '撬开苏晚对残图去向的口风', turns: 2, friction: '苏晚只肯以情报换情报', doneWhen: '苏晚承认残图在她手里', done: false },
    { text: '抢在追兵前进入密道', turns: 3, friction: '追兵已在庙外林中搜索', doneWhen: '两人进入密道并封住入口', done: false }
  ]
  assert.deepEqual(parsed.shortTerm[0].beats, stages)
  assert.deepEqual(parsed.shortTerm[1].beats, [{ text: '泼灭篝火', done: false }])
  assert.deepEqual(parsed.midTerm[0].milestones, [{ text: '走出密道', done: false }])

  let compass = readPlotCompass({
    version: 1,
    basedOnTurn: 10,
    lastCheckedTurn: 10,
    strength: 'guided',
    shortTerm: parsed.shortTerm,
    pinned: { shortTerm: 's1', midTerm: null, longTerm: null }
  })
  assert.deepEqual(compass.shortTerm[0].beats, stages)

  // 第 1 轮：链路标注预计轮数，并单列当前阶段的阻力、达成标志与逐轮节奏
  let body = plotCompassBodyText(compass)
  assert.match(body, /【▶ 1\.撬开苏晚对残图去向的口风〔约2轮〕（本轮推进目标）】 → \[○ 2\.抢在追兵前进入密道〔约3轮〕（后续留白）\]/)
  assert.match(body, /当前阶段「撬开苏晚对残图去向的口风」：预计 2 轮，本轮为第 1 轮 ｜ 阻力\/变数：苏晚只肯以情报换情报 ｜ 达成标志：苏晚承认残图在她手里/)
  assert.match(body, /阶段节奏：本轮只演当前阶段内的一个回合/)
  assert.match(body, /沉浸场景例外/)
  assert.doesNotMatch(body, /本轮已到该阶段的预计轮数|久拖破局加压/)
  assert.match(plotCompassCandidateText(compass), /target shift → 撬开苏晚对残图去向的口风 \| live friction in this stage: 苏晚只肯以情报换情报\./)

  // 硬性兑现：没到预计轮数时每轮必推，到点才要求必达
  assert.match(plotCompassBodyText(readPlotCompass({ ...compass, strength: 'strict' })), /（本轮必推阶段）/)
  assert.match(plotCompassBodyText(readPlotCompass({ ...compass, strength: 'strict', stalledTurns: 1 })), /（本轮必达目标）/)

  // 软铺垫只给阶段信息，不催进度；只铺垫节奏到点也不催兑现
  const softBody = plotCompassBodyText(readPlotCompass({ ...compass, strength: 'soft', stalledTurns: 5 }))
  assert.match(softBody, /当前阶段「撬开苏晚对残图去向的口风」/)
  assert.doesNotMatch(softBody, /阶段节奏|久拖破局加压|沉浸场景例外/)
  const foreshadowBody = plotCompassBodyText(readPlotCompass({ ...compass, pace: 'foreshadow', stalledTurns: 1 }))
  assert.match(foreshadowBody, /阶段节奏：本轮只在当前阶段内蓄势与试探/)
  assert.doesNotMatch(foreshadowBody, /本轮已到该阶段的预计轮数/)

  // 第 2 轮仍未达成：到预计轮数，提示本轮兑现，但还不加压
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 11 }).compass
  body = plotCompassBodyText(compass)
  assert.match(body, /预计 2 轮，本轮为第 2 轮/)
  assert.match(body, /本轮已到该阶段的预计轮数.*段尾停在下一阶段的入口/)
  assert.doesNotMatch(body, /久拖破局加压/)

  // 超出预计轮数才加压
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 12 }).compass
  body = plotCompassBodyText(compass)
  assert.match(body, /⚠ 久拖破局加压：节拍「撬开苏晚对残图去向的口风」已超出预计的 2 轮，连续 2 轮未达成/)
  assert.doesNotMatch(body, /本轮已到该阶段的预计轮数/)

  // 核对器拿到达成标志
  const pending = collectPendingCompassSteps(compass)
  assert.equal(pending[0].key, 'shortTerm:s1:0')
  assert.equal(pending[0].doneWhen, '苏晚承认残图在她手里')
  const progressPrompt = buildPlotCompassProgressPrompt([{ role: 'assistant', turn: 12, text: '苏晚沉默良久，仍不肯松口。' }], pending, { compass })
  assert.match(progressPrompt, /key="shortTerm:s1:0".*撬开苏晚对残图去向的口风 ｜ 达成标志：苏晚承认残图在她手里/)

  // 阶段达成后计数清零，下一阶段从第 1 轮算起；3 轮阶段演到第 3 轮也不加压
  compass = applyPlotCompassAutoProgress(compass, { completed: ['shortTerm:s1:0'], lapsed: [] }, { turn: 13 }).compass
  assert.equal(compass.stalledTurns, 0)
  body = plotCompassBodyText(compass)
  assert.match(body, /\[✓ 1\.撬开苏晚对残图去向的口风\] → 【▶ 2\.抢在追兵前进入密道〔约3轮〕（本轮推进目标）】/)
  assert.match(body, /当前阶段「抢在追兵前进入密道」：预计 3 轮，本轮为第 1 轮/)
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 14 }).compass
  compass = applyPlotCompassAutoProgress(compass, { completed: [], lapsed: [] }, { turn: 15 }).compass
  body = plotCompassBodyText(compass)
  assert.match(body, /预计 3 轮，本轮为第 3 轮/)
  assert.match(body, /本轮已到该阶段的预计轮数.*段尾留下这条路线收束后的新悬念/)
  assert.doesNotMatch(body, /久拖破局加压/)
})

test('推演模型设置全局一致：跨对话共享、不写入单局存档、广播同步与旧存档平滑迁移', async () => {
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const publishedStates = []
  const runTaskCalls = []

  const games = {
    g1: { chatId: 'c1', sessionId: 'g1', fg: { provider: 'fg-1', model: 'fg-model-1' }, bg: { provider: 'bg-1', model: 'bg-model-1' } },
    g2: { chatId: 'c2', sessionId: 'g2', fg: { provider: 'fg-2', model: 'fg-model-2' }, bg: { provider: 'bg-2', model: 'bg-model-2' } },
    gLegacyDefault: { chatId: 'c-def', sessionId: 'gLegacyDefault', fg: { provider: 'fg-d', model: 'm' }, bg: { provider: 'bg-d', model: 'm' } },
    gLegacyCustom: { chatId: 'c-cus', sessionId: 'gLegacyCustom', fg: { provider: 'fg-c', model: 'm' }, bg: { provider: 'bg-c', model: 'm' } },
    gLegacyStale: { chatId: 'c-stale', sessionId: 'gLegacyStale', fg: { provider: 'fg-s', model: 'm' }, bg: { provider: 'bg-s', model: 'm' } }
  }

  // 预置旧版按对话保存的残留数据
  gameDataMap.set('c-def:dsh-tavern-plot-compass', {
    version: 1,
    enabled: true,
    modelSelection: 'background',
    compass: { version: 1 }
  })
  gameDataMap.set('c-cus:dsh-tavern-plot-compass', {
    version: 1,
    enabled: true,
    modelSelection: { provider: 'migrated-prov', model: 'migrated-model', reasoningEffort: 'high' },
    compass: { version: 1 }
  })
  gameDataMap.set('c-stale:dsh-tavern-plot-compass', {
    version: 1,
    enabled: true,
    modelSelection: { provider: 'stale-prov', model: 'stale-model' },
    compass: { version: 1 }
  })

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gameId => games[gameId] || null,
    readLatestSettledTurn: async sessionId => ({ chatId: games[sessionId]?.chatId, sessionId, turn: 2, key: '2:0', text: '夜色沉沉。' }),
    readPendingTurn: async sessionId => ({ chatId: games[sessionId]?.chatId, sessionId, turn: 2, key: '2:0', text: '夜色沉沉。' }),
    currentKey: async () => '2:0',
    readTurn: async sessionId => ({ chatId: games[sessionId]?.chatId, sessionId, key: '2:0', turn: 2, rawText: '夜色沉沉。', text: '夜色沉沉。' }),
    readHistory: async () => [{ turn: 2, input: '环顾四周', rawText: '夜色沉沉。', text: '夜色沉沉。' }],
    readCard: async () => ({ name: '林月', description: '旅人' }),
    readPlayerName: async () => '你',
    backgroundModel: async sessionId => games[sessionId]?.bg || null,
    foregroundModel: async sessionId => games[sessionId]?.fg || null,
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      writeSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: (gameId, plugin, name) => publishedStates.push({ gameId, plugin, name }),
    runTask: async input => {
      runTaskCalls.push(input)
      await input.call('plot_compass_submit', {
        targetScope: 'all',
        playArchetypes: ['悬疑调查'],
        situationDigest: '夜色潜行。',
        shortTerm: [
          { id: 'st-1', tag: '查探', title: '查探窗影', summary: '靠近窗边查看动静。', beats: ['屏息靠近'] },
          { id: 'st-2', tag: '退避', title: '退入暗巷', summary: '先隐入暗巷观察。', beats: ['借阴影掩护'] }
        ],
        midTerm: [
          { id: 'mt-1', tag: '追查', title: '顺藤摸瓜', summary: '查清夜行者来历。', milestones: ['锁定踪迹'] },
          { id: 'mt-2', tag: '设局', title: '引蛇出洞', summary: '放出假消息设伏。', milestones: ['散布风声'] }
        ],
        longTerm: [
          { id: 'lt-1', tag: '破局', title: '揭开真相', vision: '水落石出。' },
          { id: 'lt-2', tag: '远遁', title: '全身而退', vision: '离开是非之地。' }
        ]
      })
      return { text: '', traceSessionId: 'trace-global-model' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  // 1. 先打开仅带默认 background 的旧存档，不应锁死迁移；再打开带自定义独立模型的旧存档，应自动提升为全局模型
  const defBefore = await pluginApi.callHandler('plot-compass:state', { gameId: 'gLegacyDefault' })
  assert.equal(defBefore.modelSelection, 'background')
  assert.equal(pluginDataMap.has('dsh-tavern-plot-compass'), false)

  const cusState = await pluginApi.callHandler('plot-compass:state', { gameId: 'gLegacyCustom' })
  assert.deepEqual(cusState.modelSelection, { provider: 'migrated-prov', model: 'migrated-model', reasoningEffort: 'high' })
  assert.deepEqual(pluginDataMap.get('dsh-tavern-plot-compass')?.modelSelection, {
    provider: 'migrated-prov',
    model: 'migrated-model',
    reasoningEffort: 'high'
  })

  // 已打开过的 gLegacyDefault 以及全新对话 g1 均立即共享迁移后的全局独立模型
  const defAfter = await pluginApi.callHandler('plot-compass:state', { gameId: 'gLegacyDefault' })
  assert.deepEqual(defAfter.modelSelection, { provider: 'migrated-prov', model: 'migrated-model', reasoningEffort: 'high' })
  const g1Initial = await pluginApi.callHandler('plot-compass:state', { gameId: 'g1' })
  assert.deepEqual(g1Initial.modelSelection, { provider: 'migrated-prov', model: 'migrated-model', reasoningEffort: 'high' })

  // 2. 在 g1 修改推演模型为新的独立模型，应只写全局 pluginData，不写单局 gameData，且 g2 同步生效
  const setRes = await pluginApi.callHandler('plot-compass:set-model', {
    gameId: 'g1',
    model: { provider: 'ind-prov', model: 'ind-model', reasoningEffort: 'low' }
  })
  assert.deepEqual(setRes.modelSelection, { provider: 'ind-prov', model: 'ind-model', reasoningEffort: 'low' })
  assert.equal(gameDataMap.has('c1:dsh-tavern-plot-compass'), false, '修改全局模型不应产生单局存档')

  // 开启 g1 与 g2：验证单局保存的记录里不再携带 modelSelection 字段
  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g1', enabled: true })
  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g2', enabled: true })
  assert.equal('modelSelection' in gameDataMap.get('c1:dsh-tavern-plot-compass'), false)
  assert.equal('modelSelection' in gameDataMap.get('c2:dsh-tavern-plot-compass'), false)

  const g2State = await pluginApi.callHandler('plot-compass:state', { gameId: 'g2' })
  assert.deepEqual(g2State.modelSelection, { provider: 'ind-prov', model: 'ind-model', reasoningEffort: 'low' })

  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g2', scope: 'all', wait: true })
  assert.equal(runTaskCalls.length, 1)
  assert.deepEqual(runTaskCalls[0].selection, { provider: 'ind-prov', model: 'ind-model', reasoningEffort: 'low' })

  // 3. 在 g2 切换为 foreground，g1 会收到状态广播，并在推演时自动使用 g1 自己的前台模型
  publishedStates.length = 0
  await pluginApi.callHandler('plot-compass:set-model', { gameId: 'g2', model: 'foreground' })
  await new Promise(resolve => setTimeout(resolve, 20))
  const broadcastedGames = new Set(publishedStates.filter(s => s.name === 'compass').map(s => s.gameId))
  assert.ok(broadcastedGames.has('g1') && broadcastedGames.has('g2'), '所有已打开会话都应收到最新模型状态广播')

  const g1AfterFg = await pluginApi.callHandler('plot-compass:state', { gameId: 'g1' })
  assert.equal(g1AfterFg.modelSelection, 'foreground')
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g1', scope: 'all', wait: true })
  assert.equal(runTaskCalls.length, 2)
  assert.deepEqual(runTaskCalls[1].selection, { provider: 'fg-1', model: 'fg-model-1' })

  // 4. 切换回全局 background 后，打开带有陈旧独立模型的旧存档 gLegacyStale，绝不能被旧存档覆盖
  await pluginApi.callHandler('plot-compass:set-model', { gameId: 'g1', model: 'background' })
  const staleState = await pluginApi.callHandler('plot-compass:state', { gameId: 'gLegacyStale' })
  assert.equal(staleState.modelSelection, 'background')
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'gLegacyStale', scope: 'all', wait: true })
  assert.equal(runTaskCalls.length, 3)
  assert.deepEqual(runTaskCalls[2].selection, { provider: 'bg-s', model: 'm' })

  mounted.dispose()
})

test('剧情罗盘目标导向：短期/中期/长期三跨度剧情树收敛规则、启停清除、脑暴与全段落注入', async () => {
  const {
    activePlotCompassGoal,
    applyPlotCompassGoal,
    buildPlotCompassBrainstormPrompt,
    buildPlotCompassMaterial,
    emptyPlotCompass,
    plotCompassBodyText,
    plotCompassCandidateText,
    plotCompassCompactionNote,
    plotCompassSettlementNote,
    plotCompassWorldbookScanText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  const initial = emptyPlotCompass()
  assert.deepEqual(initial.goal, { enabled: false, horizon: 'shortTerm', text: '' })
  assert.equal(activePlotCompassGoal(initial), null)
  assert.throws(() => applyPlotCompassGoal(initial, { enabled: true }), /请先输入目标内容/)
  assert.throws(() => applyPlotCompassGoal(initial, { text: '达成目标', horizon: 'invalid' }), /无效的目标跨度选项/)

  // 1. 短期目标（shortTerm）：近期所有分支终点直达该结果，中长期以此为因果起点顺延
  const shortGoalCompass = applyPlotCompassGoal(initial, {
    horizon: 'shortTerm',
    text: '在破庙雨夜内说服苏晚交出北岭残图并暂时结盟'
  })
  assert.deepEqual(shortGoalCompass.goal, {
    enabled: true,
    horizon: 'shortTerm',
    text: '在破庙雨夜内说服苏晚交出北岭残图并暂时结盟'
  })
  const shortMaterial = buildPlotCompassMaterial({
    card: { name: '苏晚' },
    messages: [{ role: 'assistant', turn: 2, text: '雨夜破庙的火光摇曳。' }],
    compass: shortGoalCompass,
    scope: 'all'
  })
  assert.match(shortMaterial, /<player_goal>[\s\S]*Target Horizon \(短期\): shortTerm[\s\S]*说服苏晚交出北岭残图并暂时结盟[\s\S]*Target Horizon — Direct Fulfillment[\s\S]*<\/player_goal>/)
  assert.match(shortMaterial, /MANDATORY GOAL ORIENTATION \[短期 · shortTerm\]/)

  // 未手动点亮单张卡片时，目标导向本身即可激活正文导演指令、候选引导、世界书扫描、结算与归卷保鲜
  const shortBody = plotCompassBodyText(shortGoalCompass)
  assert.match(shortBody, /🎯 玩家锁定目标导向〔短期 · 2–5轮内达成〕：在破庙雨夜内说服苏晚交出北岭残图并暂时结盟/)
  assert.match(shortBody, /本轮推进目标/)
  assert.match(plotCompassCandidateText(shortGoalCompass), /\[PLAYER GOAL ORIENTATION · shortTerm\].*说服苏晚交出北岭残图并暂时结盟/)
  assert.equal(plotCompassWorldbookScanText(shortGoalCompass), '在破庙雨夜内说服苏晚交出北岭残图并暂时结盟')
  assert.match(plotCompassSettlementNote(shortGoalCompass), /目标导向〔短期〕：「在破庙雨夜内说服苏晚交出北岭残图并暂时结盟」/)
  assert.match(plotCompassCompactionNote(shortGoalCompass), /目标导向〔短期〕：在破庙雨夜内说服苏晚交出北岭残图并暂时结盟/)

  // 2. 中期目标（midTerm）：短期路线铺垫阶梯，中期路线收束兑现，长期作为已达成前置顺延
  const midGoalCompass = applyPlotCompassGoal(shortGoalCompass, {
    horizon: 'midTerm',
    text: '在江南武林大会揭穿盟主伪善面目并全身而退'
  })
  const midMaterial = buildPlotCompassMaterial({
    card: { name: '苏晚' },
    messages: [{ role: 'assistant', turn: 2, text: '雨夜破庙的火光摇曳。' }],
    compass: midGoalCompass,
    scriptWindow: { cursor: 0, total: 3, chunks: [{ id: 'c1', text: '原著中主角隐忍退让。' }] },
    scope: 'all'
  })
  assert.match(midMaterial, /Target Horizon \(中期\): midTerm/)
  assert.match(midMaterial, /Immediate Stepping Stones/)
  assert.match(midMaterial, /Target Horizon — Chapter Culmination/)
  assert.match(midMaterial, /Player Goal-Oriented Mode is active: align ALL routes toward `<player_goal>`/)

  // 3. 长期目标（longTerm）：全新生成（fresh: true）与脑暴对话均持续保留并导向该终局结果
  const longGoalCompass = applyPlotCompassGoal(midGoalCompass, {
    horizon: 'longTerm',
    text: '查明当年灭门真相，携手重开北岭山门'
  })
  const withOldRoutes = readPlotCompass({
    ...longGoalCompass,
    shortTerm: [{ id: 's1', tag: '旧径', title: '旧短期路线', summary: '旧摘要', beats: ['旧节拍'] }],
    midTerm: [{ id: 'm1', tag: '旧章', title: '旧中期路线', summary: '旧摘要', milestones: ['旧节点'] }],
    longTerm: [{ id: 'l1', tag: '隐退', title: '焚图隐退', vision: '放弃山门隐居' }]
  })
  const freshMaterial = buildPlotCompassMaterial({
    card: { name: '苏晚' },
    compass: withOldRoutes,
    scope: 'all',
    fresh: true
  })
  assert.doesNotMatch(freshMaterial, /<existing_plot_compass>/)
  assert.match(freshMaterial, /<player_goal>[\s\S]*Target Horizon \(长期\): longTerm[\s\S]*Target Horizon — Endgame Fulfillment[\s\S]*携手重开北岭山门/)
  assert.match(freshMaterial, /FRESH REBUILD explicitly requested by the player while `<player_goal>` is active/)

  const brainstormPrompt = buildPlotCompassBrainstormPrompt({
    card: { name: '苏晚' },
    compass: withOldRoutes,
    message: '帮我想几个切入点'
  })
  assert.match(brainstormPrompt, /<player_goal>[\s\S]*携手重开北岭山门/)

  // 4. 暂停与清除目标导向
  const paused = applyPlotCompassGoal(longGoalCompass, { enabled: false })
  assert.equal(paused.goal.enabled, false)
  assert.equal(paused.goal.text, '查明当年灭门真相，携手重开北岭山门')
  assert.equal(activePlotCompassGoal(paused), null)
  assert.equal(plotCompassBodyText(paused), '')
  assert.doesNotMatch(buildPlotCompassMaterial({ card: { name: '苏晚' }, compass: paused }), /<player_goal>/)

  const resumed = applyPlotCompassGoal(paused, { enabled: true })
  assert.equal(activePlotCompassGoal(resumed)?.horizon, 'longTerm')

  const cleared = applyPlotCompassGoal(resumed, { text: '' })
  assert.deepEqual(cleared.goal, { enabled: false, horizon: 'longTerm', text: '' })
})

test('剧情罗盘目标导向 RPC 全链路：设置目标、重推剧情树、全新生成保留目标、归卷演进与客户端面板契约', async () => {
  const clientCode = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  assert.match(clientCode, /plot-compass:set-goal/)
  assert.match(clientCode, /PC_GOAL_HORIZON_OPTIONS/)
  assert.match(clientCode, /保存并推演剧情树/)

  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const runTaskCalls = []
  let currentTurn = 4

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gameId => gameId === 'gGoal' ? { chatId: 'cGoal', sessionId: 'gGoal' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'cGoal', sessionId: 'gGoal', turn: currentTurn, key: `${currentTurn}:0`, text: '议事堂内暗流涌动。' }),
    readPendingTurn: async () => ({ chatId: 'cGoal', sessionId: 'gGoal', turn: currentTurn, key: `${currentTurn}:0`, text: '议事堂内暗流涌动。' }),
    currentKey: async () => `${currentTurn}:0`,
    readTurn: async () => ({ chatId: 'cGoal', sessionId: 'gGoal', key: `${currentTurn}:0`, turn: currentTurn, rawText: '议事堂内暗流涌动。', text: '议事堂内暗流涌动。' }),
    readHistory: async () => [{ turn: currentTurn, input: '我环视众长老', rawText: '议事堂内暗流涌动。', text: '议事堂内暗流涌动。' }],
    readCard: async () => ({ name: '沈清秋', description: '宗门执剑长老' }),
    readPlayerName: async () => '陆行舟',
    backgroundModel: async () => ({ provider: 'bg-prov', model: 'bg-model' }),
    readPlayMaterial: async () => ({ posture: '立于议事堂阶前', guides: [], ledger: { location: '议事堂' }, worldbookEntries: [] }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      writeSettings: async () => {}
    },
    pluginData: { read: async () => null, save: async () => {} },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      runTaskCalls.push(input)
      await input.call('plot_compass_submit', {
        targetScope: 'all',
        playArchetypes: ['权谋博弈'],
        situationDigest: '众长老各怀心思，掌门印信悬而未决。',
        shortTerm: [
          { id: 'st-g1', tag: '亮出旧诏', title: '当堂呈验先师遗诏', summary: '借遗诏压服摇摆长老，打开夺印切口。', beats: ['出示遗诏残卷', '迫使大长老验印'] },
          { id: 'st-g2', tag: '分化旁支', title: '私下许诺刑堂席位拉拢二长老', summary: '先拆解反对同盟，为夺取印信铺路。', beats: ['休会密谈许利', '联名重开议事'] }
        ],
        midTerm: [
          { id: 'mt-g1', tag: '正名夺印', title: '宗门大比立威执掌掌门印信', summary: '在宗门大比与长老公议中正面夺回掌门印信。', milestones: ['查清叛徒账册', '大比挫败对手', '正式执掌掌门印信'] },
          { id: 'mt-g2', tag: '暗棋逼宫', title: '控制护山大阵迫使大长老交出印信', summary: '以阵枢与铁证双线合围，兵不血刃接掌掌门印信。', milestones: ['秘密接管阵枢', '公布勾结铁证', '大长老交出掌门印信'] }
        ],
        longTerm: [
          { id: 'lt-g1', tag: '执印革新', title: '执掌印信后重整宗门戒律', vision: '稳坐掌门之位，涤荡旧弊威震北境。' },
          { id: 'lt-g2', tag: '执印北伐', title: '凭掌门印信号令诸峰反攻北境', vision: '以新任掌门之姿统合宗门剑指宿敌。' }
        ]
      })
      return { text: '', traceSessionId: 'trace-goal' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'gGoal', enabled: true })

  // 设置中期目标导向
  const setGoalRes = await pluginApi.callHandler('plot-compass:set-goal', {
    gameId: 'gGoal',
    horizon: 'midTerm',
    text: '夺回宗门掌门印信并坐稳少掌门之位'
  })
  assert.deepEqual(setGoalRes.plotCompass.goal, {
    enabled: true,
    horizon: 'midTerm',
    text: '夺回宗门掌门印信并坐稳少掌门之位'
  })

  // 推演剧情树：系统提示词与请求素材都必须包含目标导向收敛规则
  const genRes = await pluginApi.callHandler('plot-compass:generate', { gameId: 'gGoal', scope: 'all', wait: true })
  assert.equal(genRes.status, 'done')
  assert.equal(runTaskCalls.length, 1)
  assert.match(runTaskCalls[0].system, /Goal-Oriented Convergence Mode/)
  assert.match(runTaskCalls[0].prompt, /<player_goal>[\s\S]*夺回宗门掌门印信并坐稳少掌门之位/)

  // 即使未点亮具体路线卡片，由于开启了目标导向，推进轮次后触发归卷（context-compacted）也会自动演进延续该目标
  currentTurn = 7
  storyEvents.emit('context-compacted', { sessionId: 'gGoal' })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(runTaskCalls.length, 2)
  assert.match(runTaskCalls[1].prompt, /导向达成玩家设定的中期目标结果「夺回宗门掌门印信并坐稳少掌门之位」/)

  // 全新生成（fresh: true）作废旧路线后，玩家设置的目标导向依然保留并约束新剧情树
  const freshRes = await pluginApi.callHandler('plot-compass:generate', { gameId: 'gGoal', scope: 'all', fresh: true, wait: true })
  assert.equal(freshRes.plotCompass.goal.enabled, true)
  assert.equal(freshRes.plotCompass.goal.text, '夺回宗门掌门印信并坐稳少掌门之位')
  assert.equal(runTaskCalls.length, 3)
  assert.doesNotMatch(runTaskCalls[2].prompt, /<existing_plot_compass>/)
  assert.match(runTaskCalls[2].prompt, /<player_goal>[\s\S]*夺回宗门掌门印信并坐稳少掌门之位/)

  mounted.dispose()
})

test('插件候选联动 runner 通过 liveTavernView.getSnapshot 读取最新消息 ID', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /liveTavernView\.snapshot\(/, 'liveTavernView 没有 snapshot 方法，必须使用 getSnapshot')
  assert.match(
    source,
    /attachCandidateRunner\(async function \(sessionId, guidance\) \{[\s\S]*?liveTavernView\.getSnapshot\(sessionId\)/,
    'attachCandidateRunner 应调用 liveTavernView.getSnapshot(sessionId)'
  )
})

test('剧情罗盘剧情规划条目上限：默认 4、校验截断、动态工具 Schema、提示词与候选角标联动', async () => {
  const {
    PLOT_COMPASS_DEFAULT_MAX_ROUTES,
    applyPlotCompassPreferences,
    buildPlotCompassChatSubmitTool,
    buildPlotCompassMaterial,
    buildPlotCompassSubmitTool,
    emptyPlotCompass,
    parsePlotCompassSubmission,
    plotCompassCandidateText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  const makeShort = count => Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    tag: `今期${i + 1}`,
    title: `今期路线${i + 1}`,
    summary: `今期摘要${i + 1}`,
    beats: [{ text: `节拍${i + 1}`, done: false }]
  }))
  const makeMid = count => Array.from({ length: count }, (_, i) => ({
    id: `m${i + 1}`,
    tag: `中期${i + 1}`,
    title: `中期路线${i + 1}`,
    summary: `中期摘要${i + 1}`,
    milestones: [{ text: `里程碑${i + 1}`, done: false }]
  }))
  const makeLong = count => Array.from({ length: count }, (_, i) => ({
    id: `l${i + 1}`,
    tag: `长期${i + 1}`,
    title: `长期路线${i + 1}`,
    vision: `长期愿景${i + 1}`
  }))

  // 默认上限为 4
  const empty = emptyPlotCompass()
  assert.equal(PLOT_COMPASS_DEFAULT_MAX_ROUTES, 4)
  assert.equal(empty.maxRoutes, 4)
  assert.equal(readPlotCompass(null).maxRoutes, 4)

  // 参数校验：非法值拒绝
  assert.throws(() => applyPlotCompassPreferences(empty, { maxRoutes: 0 }), /1–10/)
  assert.throws(() => applyPlotCompassPreferences(empty, { maxRoutes: 11 }), /1–10/)
  assert.throws(() => applyPlotCompassPreferences(empty, { maxRoutes: 2.5 }), /1–10/)
  assert.throws(() => applyPlotCompassPreferences(empty, { maxRoutes: true }), /1–10/)

  // 动态工具 Schema
  const tool6 = buildPlotCompassSubmitTool(6)
  assert.equal(tool6.parameters.properties.shortTerm.minItems, 2)
  assert.equal(tool6.parameters.properties.shortTerm.maxItems, 6)
  assert.equal(tool6.parameters.properties.midTerm.maxItems, 6)
  assert.equal(tool6.parameters.properties.longTerm.maxItems, 6)

  const chatTool1 = buildPlotCompassChatSubmitTool(1)
  assert.equal(chatTool1.parameters.properties.shortTerm.minItems, 1)
  assert.equal(chatTool1.parameters.properties.shortTerm.maxItems, 1)

  // parsePlotCompassSubmission 按上限保留 / 允许 1 条
  const parsed6 = parsePlotCompassSubmission({
    playArchetypes: ['权谋博弈'],
    situationDigest: '测试局势',
    shortTerm: makeShort(7),
    midTerm: makeMid(6),
    longTerm: makeLong(6)
  }, { maxRoutes: 6 })
  assert.equal(parsed6.shortTerm.length, 6)
  assert.equal(parsed6.midTerm.length, 6)
  assert.equal(parsed6.longTerm.length, 6)

  const parsed1 = parsePlotCompassSubmission({
    playArchetypes: ['权谋博弈'],
    situationDigest: '单线测试',
    shortTerm: makeShort(1),
    midTerm: makeMid(1),
    longTerm: makeLong(1)
  }, { maxRoutes: 1 })
  assert.equal(parsed1.shortTerm.length, 1)

  // 调低上限会立即裁剪已有路线并清理失效点亮
  const expanded = readPlotCompass({
    version: 1,
    maxRoutes: 6,
    shortTerm: makeShort(6),
    midTerm: makeMid(6),
    longTerm: makeLong(6),
    pinned: { shortTerm: 's5', midTerm: 'm2', longTerm: 'l6' }
  })
  assert.equal(expanded.shortTerm.length, 6)
  assert.equal(expanded.pinned.shortTerm, 's5')

  // 候选角标在 maxRoutes=6 且未点亮时不被硬截断到 4 条
  const candText = plotCompassCandidateText({
    ...expanded,
    pinned: { shortTerm: null, midTerm: null, longTerm: null }
  })
  assert.match(candText, /今期5/)
  assert.match(candText, /今期6/)

  const shrunk = applyPlotCompassPreferences(expanded, { maxRoutes: 3 })
  assert.equal(shrunk.maxRoutes, 3)
  assert.equal(shrunk.shortTerm.length, 3)
  assert.equal(shrunk.midTerm.length, 3)
  assert.equal(shrunk.longTerm.length, 3)
  assert.equal(shrunk.pinned.shortTerm, null)
  assert.equal(shrunk.pinned.midTerm, 'm2')
  assert.equal(shrunk.pinned.longTerm, null)

  // 推演请求素材明确告知当前上限
  const material = buildPlotCompassMaterial({
    card: { name: '林疏' },
    messages: [],
    compass: shrunk,
    scope: 'all'
  })
  assert.match(material, /at most 3 routes per horizon/)
})

test('剧情罗盘条目上限 RPC 全链路与客户端面板契约', async () => {
  const clientCode = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  assert.match(clientCode, /PC_MAX_ROUTES_PRESETS/)
  assert.match(clientCode, /剧情规划条目上限/)
  assert.match(clientCode, /maxRoutes/)

  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const runTaskCalls = []

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gameId => gameId === 'gLimit' ? { chatId: 'cLimit', sessionId: 'gLimit' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'cLimit', sessionId: 'gLimit', turn: 3, key: '3:0', text: '案卷上出现新线索。' }),
    readPendingTurn: async () => ({ chatId: 'cLimit', sessionId: 'gLimit', turn: 3, key: '3:0', text: '案卷上出现新线索。' }),
    currentKey: async () => '3:0',
    readTurn: async () => ({ chatId: 'cLimit', sessionId: 'gLimit', key: '3:0', turn: 3, rawText: '案卷上出现新线索。', text: '案卷上出现新线索。' }),
    readHistory: async () => [{ turn: 3, input: '查案', rawText: '案卷上出现新线索。', text: '案卷上出现新线索。' }],
    readCard: async () => ({ name: '沈砚', description: '大理寺少卿' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg-prov', model: 'bg-model' }),
    readPlayMaterial: async () => ({ posture: '大理寺书房', guides: [], ledger: { location: '大理寺' }, worldbookEntries: [] }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      writeSettings: async () => {}
    },
    pluginData: { read: async () => null, save: async () => {} },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      runTaskCalls.push(input)
      const makeRoutes = (prefix, count, field) => Array.from({ length: count }, (_, i) => ({
        id: `${prefix}${i + 1}`,
        tag: `${prefix}签${i + 1}`,
        title: `${prefix}路线${i + 1}`,
        ...(field === 'vision'
          ? { vision: `${prefix}终局${i + 1}` }
          : { summary: `${prefix}摘要${i + 1}`, [field]: [{ text: `${prefix}步${i + 1}`, done: false }] })
      }))
      await input.call('plot_compass_submit', {
        targetScope: 'all',
        playArchetypes: ['悬疑调查'],
        situationDigest: '多线并进',
        shortTerm: makeRoutes('s', 5, 'beats'),
        midTerm: makeRoutes('m', 5, 'milestones'),
        longTerm: makeRoutes('l', 5, 'vision')
      })
      return { text: '', traceSessionId: 'trace-limit' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'gLimit', enabled: true })
  const initState = await pluginApi.callHandler('plot-compass:state', { gameId: 'gLimit' })
  assert.equal(initState.plotCompass.maxRoutes, 4)

  // 通过偏好 RPC 将上限调至 6
  const prefRes = await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'gLimit', maxRoutes: 6 })
  assert.equal(prefRes.plotCompass.maxRoutes, 6)

  // 推演时工具 schema maxItems 为 6，返回 5 条全部保留
  const genRes = await pluginApi.callHandler('plot-compass:generate', { gameId: 'gLimit', scope: 'all', wait: true })
  assert.equal(genRes.status, 'done')
  assert.equal(runTaskCalls.length, 1)
  assert.equal(runTaskCalls[0].tools[0].parameters.properties.shortTerm.maxItems, 6)
  assert.equal(genRes.plotCompass.shortTerm.length, 5)
  assert.equal(genRes.plotCompass.midTerm.length, 5)
  assert.equal(genRes.plotCompass.longTerm.length, 5)

  // 调低上限为 2 后立刻截断已有路线
  const shrinkRes = await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'gLimit', maxRoutes: 2 })
  assert.equal(shrinkRes.plotCompass.maxRoutes, 2)
  assert.equal(shrinkRes.plotCompass.shortTerm.length, 2)
  assert.equal(shrinkRes.plotCompass.midTerm.length, 2)
  assert.equal(shrinkRes.plotCompass.longTerm.length, 2)

  mounted.dispose()
})

test('剧情罗盘面板：命运之骰同款工作台双页签与 ? / × 详细说明展开收起', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 4,
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    plotCompass: {
      strength: 'guided',
      pace: 'natural',
      stalledTurns: 0,
      blindBox: false,
      customDirective: '',
      goal: { enabled: false, horizon: 'shortTerm', text: '' },
      autoUpdateInterval: 0,
      maxRoutes: 4,
      playArchetypes: ['奇幻冒险'],
      customArchetypes: [],
      situationDigest: '雨夜暂歇破庙，神龛后似有异响。',
      shortTerm: [
        { id: 'st-1', tag: '探神龛', title: '挪开神龛查探密道', summary: '顺风声挪动神龛，发现北岭密道。', beats: [{ text: '试探底座', turns: 2, friction: '底座下压着半截断符', doneWhen: '神龛挪开露出暗道入口', done: false }] }
      ],
      midTerm: [],
      longTerm: [],
      pinned: { shortTerm: 'st-1', midTerm: null, longTerm: null },
      archived: [],
      chatHistory: [],
      basedOnTurn: 4
    }
  }
  const calls = []
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async callHost(name, args) {
      calls.push([name, args])
      if (name === 'plot-compass:state') return statePayload
      if (name === 'plot-compass:set-preferences') {
        Object.assign(statePayload.plotCompass, args)
        return { plotCompass: statePayload.plotCompass }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui' })) })
  assert.ok(host.querySelector('.pc-root.pc-workbench'), '应当使用命运之骰同款工作台根节点')
  assert.match(host.textContent, /挪开神龛查探密道/)
  // 今期节拍显示预计轮数、阻力与达成标志，漏斗区显示当前节拍演到第几轮
  assert.match(host.textContent, /约2轮/)
  assert.match(host.textContent, /阻力：底座下压着半截断符 ｜ 达成：神龛挪开露出暗道入口/)
  assert.match(host.textContent, /节拍进度：第 1 轮 \/ 约 2 轮/)

  // 顶栏 ? 点开变 × 并展示多段说明，点「收起」还原
  const topHelp = host.querySelector('button.pc-help-btn')
  assert.equal(topHelp.textContent, '?')
  await act(async () => { topHelp.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(topHelp.textContent, '×')
  const pop = host.querySelector('.pc-help-pop')
  assert.ok(pop)
  assert.ok(pop.querySelectorAll('.pc-help-line').length >= 3)
  await act(async () => { pop.querySelector('button.pc-help-close').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(host.querySelectorAll('.pc-help-pop').length, 0)
  assert.equal(topHelp.textContent, '?')

  // 第一页头部包含「游玩类型标签」与「目标导向」及其独立问号
  for (const label of ['查看说明：游玩类型标签', '查看说明：目标导向']) {
    const btn = [...host.querySelectorAll('button.pc-help-btn')].find(b => b.getAttribute('aria-label') === label)
    assert.ok(btn, `路线与推演页头部应当存在 ${label}`)
  }

  // 切换到「脑爆」独立页签：检验局势定格、快捷灵感芯片与路线聚焦联动
  const brainstormTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('脑爆'))
  assert.ok(brainstormTab, '应当存在独立「脑爆」页签')
  await act(async () => { brainstormTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(host.querySelector('.pc-brainstorm-layout'), '脑爆页签应渲染独立全高工作台容器')
  assert.match(host.textContent, /当前局势定格/)
  assert.match(host.textContent, /雨夜暂歇破庙，神龛后似有异响。/)
  assert.ok([...host.querySelectorAll('button.pc-help-btn')].some(b => b.getAttribute('aria-label') === '查看说明：脑爆灵感'))

  // 切回「路线」页签并点击路线卡「💬 带此路线去脑爆」，验证自动切入聚焦态并附带上下文发消息
  const routesTabBtn = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('路线'))
  await act(async () => { routesTabBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const focusBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '💬 带此路线去脑爆')
  assert.ok(focusBtn, '路线卡片应提供「💬 带此路线去脑爆」联动按钮')
  await act(async () => { focusBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(host.querySelector('.pc-focus-banner'), '点击后应自动切入脑爆页签并显示路线聚焦横幅')
  assert.match(host.textContent, /正在围绕此路线脑爆/)
  assert.match(host.textContent, /📎 引用：〔探神龛〕挪开神龛查探密道/)
  const quickChip = [...host.querySelectorAll('button.pc-quick-chip')].find(b => b.textContent.includes('给反派加反制'))
  assert.ok(quickChip, '路线聚焦态应切换为路线专属快捷灵感芯片')
  await act(async () => { quickChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(
    calls.some(([name, args]) => name === 'plot-compass:chat' && /挪开神龛查探密道/.test(args.message || '')),
    '路线聚焦态发送脑暴消息应附带聚焦路线上下文'
  )
  const exitFocusBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '× 退出聚焦')
  assert.ok(exitFocusBtn)
  await act(async () => { exitFocusBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(host.querySelector('.pc-focus-banner'), null, '退出聚焦后应恢复全局脑爆上下文条')

  // 切换到「设置」页签：其余设置项均有独立 ? 按钮，且点开不发 RPC
  const settingsTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent === '设置')
  assert.ok(settingsTab, '应当存在「设置」页签')
  await act(async () => { settingsTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const callsBefore = calls.length
  for (const label of ['查看说明：约束力度', '查看说明：推进节奏', '查看说明：盲盒防剧透模式', '查看说明：自动更新间隔', '查看说明：每层条目上限', '查看说明：推演模型']) {
    const btn = [...host.querySelectorAll('button.pc-help-btn')].find(b => b.getAttribute('aria-label') === label)
    assert.ok(btn, `设置页应当存在 ${label}`)
  }
  const strengthHelp = [...host.querySelectorAll('button.pc-help-btn')].find(b => b.getAttribute('aria-label') === '查看说明：约束力度')
  await act(async () => { strengthHelp.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.querySelector('.pc-help-pop').textContent, /软铺垫/)
  assert.equal(calls.length, callsBefore)

  await act(async () => { root.unmount() })
})

test('plot-compass:model-reasoning 兼容 DSH 标准 info.reasoning.efforts 与旧版字段', async () => {
  const storyEvents = createStoryEvents()
  const modelInfos = {
    'google/gemini-4-neon': { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } },
    'legacy/flat': { reasoningEfforts: ['medium', { id: 'max', name: 'Max' }] },
    'legacy/caps': { capabilities: { reasoningEfforts: [{ id: 'minimal', name: 'Minimal' }] } },
    'plain/no-effort': { context: { contextWindow: 128000 } }
  }
  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async () => null,
    readLatestSettledTurn: async () => null,
    readPendingTurn: async () => null,
    currentKey: async () => null,
    readTurn: async () => null,
    readHistory: async () => [],
    readCard: async () => null,
    readPlayerName: async () => '你',
    backgroundModel: async () => null,
    foregroundModel: async () => null,
    data: {
      readGame: async () => null,
      saveGame: async () => {},
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      writeSettings: async () => {}
    },
    pluginData: {
      read: async () => null,
      save: async () => {}
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async () => ({ text: '' })
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx, {
    llm: {
      async resolveModelInfo(provider, model) {
        return modelInfos[`${provider}/${model}`] || null
      }
    }
  })

  const standard = await pluginApi.callHandler('plot-compass:model-reasoning', { provider: 'google', model: 'gemini-4-neon' })
  assert.deepEqual(standard, {
    ok: true,
    reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] }
  })

  const flat = await pluginApi.callHandler('plot-compass:model-reasoning', { provider: 'legacy', model: 'flat' })
  assert.deepEqual(flat, {
    ok: true,
    reasoning: { efforts: [{ id: 'medium', name: 'medium' }, { id: 'max', name: 'Max' }] }
  })

  const caps = await pluginApi.callHandler('plot-compass:model-reasoning', { provider: 'legacy', model: 'caps' })
  assert.deepEqual(caps, {
    ok: true,
    reasoning: { efforts: [{ id: 'minimal', name: 'Minimal' }] }
  })

  const empty = await pluginApi.callHandler('plot-compass:model-reasoning', { provider: 'plain', model: 'no-effort' })
  assert.deepEqual(empty, { ok: true, reasoning: null })

  mounted.dispose()
})

test('小说参考纯域逻辑：粘贴切块、骨架合并续拆、结构化用与顺轨改编提示词、游标边界钳制与防泄露', async () => {
  const {
    MAX_PASTE_TEXT_CHARS,
    NOVEL_EXCERPT_TOOL_NAME,
    NOVEL_INSPECT_TOOL_NAME,
    advanceNovelCursorOnComplete,
    applyNovelCursorUpdate,
    buildNovelAnalyzePrompt,
    buildNovelReferenceSection,
    executeNovelToolCall,
    mergeNovelBlueprintBatch,
    parseNovelBlueprintSubmission,
    projectBlueprintForClient,
    splitPasteTextToChunks
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/novel-reference.js')
  const {
    applyPlotCompassNovelRef,
    buildPlotCompassMaterial,
    mergePlotCompassUpdate,
    parsePlotCompassSubmission,
    plotCompassBodyText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  // 1. 粘贴切块按约 500 汉字/块且单块不超 1600 字符
  const longText = Array.from({ length: 120 }, (_, i) => `第${i + 1}句雨夜长街风声急，暗处有人低声试探残图下落。`).join('')
  const chunks = splitPasteTextToChunks(longText, 500)
  assert.ok(chunks.length >= 4 && MAX_PASTE_TEXT_CHARS === 30000)
  assert.ok(chunks.every((c, idx) => c.order === idx && c.text.length > 0 && c.text.length <= 1600))

  // 2. 拆书解析与增量续拆合并
  const analyzePrompt1 = buildNovelAnalyzePrompt({
    title: '夜雨暗卷',
    chunks: chunks.slice(0, 2),
    totalChunks: 4,
    startChunk: 0,
    sampledChunks: [{ order: 3, text: '末章采样文本。' }]
  })
  assert.match(analyzePrompt1, /<source_window>/)
  assert.match(analyzePrompt1, /<book_wide_samples>/)

  const parsedBatch1 = parseNovelBlueprintSubmission({
    dna: {
      toneAndPacing: '冷峻悬疑，三拍一小转折',
      conflictEngines: ['信息差反制'],
      frictionPatterns: ['盟友各自隐瞒底牌'],
      twistTechniques: ['先抑后扬亮出后手'],
      arcStructure: '试探 → 反制 → 揭底'
    },
    units: [
      {
        chapterLabel: '暗室试探与反咬筹码',
        scenePatterns: ['试探谈判', '信息差'],
        dramaticCore: '[主角方] 借半枚假筹码迫使 [施压者] 露出真正诉求。',
        conflictEngine: '双方各怀秘密，谁先交底谁吃亏',
        frictionDesign: '[施压者] 早已在门外安排耳目并设下三息倒计时',
        twistOrPayoff: '反客为主掌握谈判主导权',
        stakes: '筹码归属与合作破裂风险',
        chunkStart: 0,
        chunkEnd: 99 // 应被钳制到 maxChunkOrder
      }
    ],
    sourceEntities: ['谢无咎', '天机阁']
  }, { startIndex: 0, minChunkOrder: 0, maxChunkOrder: 1 })
  assert.equal(parsedBatch1.units[0].chunkEnd, 1)

  const bp1 = mergeNovelBlueprintBatch(null, parsedBatch1, {
    id: 'bp-test',
    title: '夜雨暗卷',
    sourceKind: 'paste',
    sourceHash: 'abc123',
    totalChunks: 4,
    nextIndexedChunks: 2,
    sourceChars: longText.length,
    pasteChunks: chunks,
    now: 1000
  })

  const parsedBatch2 = parseNovelBlueprintSubmission({
    dna: {
      toneAndPacing: '冷峻悬疑',
      conflictEngines: ['信息差反制', '限时突围'],
      frictionPatterns: ['第三方势力趁乱插手'],
      twistTechniques: ['借刀杀人反制'],
      arcStructure: '升级 → 决裂'
    },
    units: [
      {
        chapterLabel: '雨夜断桥截杀',
        scenePatterns: ['追逃交锋'],
        dramaticCore: '[主角方] 在退路被封时借 [第三方势力] 搅浑局势脱身。',
        conflictEngine: '多方势力狭窄地形遭遇',
        frictionDesign: '桥头伏兵封死常规出口，强行硬闯必留伤势代价',
        twistOrPayoff: '弃车保帅反将追兵引向对手阵营',
        chunkStart: 2,
        chunkEnd: 3
      }
    ],
    sourceEntities: ['断云桥']
  }, { startIndex: 1, minChunkOrder: 2, maxChunkOrder: 3 })

  const bp2 = mergeNovelBlueprintBatch(bp1, parsedBatch2, {
    nextIndexedChunks: 4,
    now: 2000
  })
  assert.equal(bp2.units.length, 2)
  assert.deepEqual(bp2.units.map(u => u.index), [0, 1])
  assert.deepEqual(bp2.dna.conflictEngines, ['信息差反制', '限时突围'])
  assert.deepEqual(bp2.sourceEntities, ['谢无咎', '天机阁', '断云桥'])

  // 投影给前端时不暴露 pasteChunks 和 sourceEntities
  const projected = projectBlueprintForClient(bp2)
  assert.equal('pasteChunks' in projected, false)
  assert.equal('sourceEntities' in projected, false)

  // 3. 结构化用 vs 顺轨改编 Prompt 与优先级声明、黑名单防串戏
  let compass = applyPlotCompassNovelRef({ version: 1 }, {
    blueprintId: bp2.id,
    enabled: true,
    mode: 'adapt_structure',
    weight: 'balanced'
  }, { totalUnits: bp2.units.length })
  compass = readPlotCompass({
    ...compass,
    goal: { enabled: true, horizon: 'shortTerm', text: '迫使苏晚交出北岭真图' }
  })

  const materialAdapt = buildPlotCompassMaterial({
    card: { name: '苏晚', description: '夜行侠客' },
    messages: [{ role: 'user', turn: 1, text: '我盯着她袖口。' }, { role: 'assistant', turn: 1, text: '苏晚按住剑柄。' }],
    compass,
    novelContext: { blueprint: bp2, novelRef: compass.novelRef }
  })
  assert.match(materialAdapt, /<novel_reference_blueprint>/)
  assert.match(materialAdapt, /ADAPT_STRUCTURE/)
  assert.match(materialAdapt, /<latest_scene_snapshot>.*<player_goal>.*<novel_reference_blueprint>/)
  assert.match(materialAdapt, /FORBIDDEN source proper nouns.*谢无咎.*天机阁.*断云桥/)
  assert.match(materialAdapt, /beats\[\]\.friction/)

  // 顺轨改编游标模式
  const compassTrack = applyPlotCompassNovelRef(compass, { mode: 'track_arc', cursorUnit: 0 }, { totalUnits: bp2.units.length })
  const trackSection = buildNovelReferenceSection({
    blueprint: bp2,
    novelRef: compassTrack.novelRef,
    maxRoutes: 4,
    hasActiveGoal: false,
    hasScriptWindow: false
  })
  assert.match(trackSection, /TRACK_ARC/)
  assert.match(trackSection, /CURRENT CURSOR UNIT/)
  assert.match(trackSection, /Upcoming Lookahead Units/)
  assert.match(trackSection, /novelCursorUpdate/)

  // 4. 提交解析、游标边界钳制与前台零串戏检查
  const sub = parsePlotCompassSubmission({
    playArchetypes: ['悬疑调查'],
    situationDigest: '雨夜对峙一触即发。',
    shortTerm: [
      {
        id: 'st-n1', tag: '假图试探', title: '以半卷残页诈出真图去向', summary: '借信息差反向试探对方底线。',
        beats: [{ text: '抛出假线索逼问反应', turns: 2, friction: '苏晚同样怀疑你在设局拖延', doneWhen: '苏晚失言漏出真图线索' }],
        novelTechnique: '借假筹码制造信息差反客为主',
        sourceHook: '顺轨改编'
      },
      { id: 'st-n2', tag: '撤离破庙', title: '暂避锋芒另寻切口', summary: '先拉开距离观察敌动向。', beats: [{ text: '退到庙檐下僵持', turns: 2, friction: '大雨倾盆视线受阻', doneWhen: '摸清庙外埋伏人数' }] }
    ],
    midTerm: [
      { id: 'mt-n1', tag: '北岭对局', title: '潜入北岭核对旧账', summary: '顺线索摸向旧寨。', milestones: ['摸进外围', '质询证人'] },
      { id: 'mt-n2', tag: '借势脱身', title: '引第三方搅局', summary: '借追兵彼此牵制。', milestones: ['散布风声', '趁乱破局'] }
    ],
    longTerm: [
      { id: 'lt-n1', tag: '真相大白', title: '掀开北岭旧案', vision: '双双直面旧日真凶。' },
      { id: 'lt-n2', tag: '各自天涯', title: '交易两清分道扬镳', vision: '拿到所需后各奔前程。' }
    ],
    novelCursorUpdate: {
      nextCursorUnit: 99,
      markAdaptedUnits: [0],
      graftNote: '已借暗室试探嫁接进破庙对峙，顺延至下一单元'
    }
  })
  assert.equal(sub.shortTerm[0].novelTechnique, '借假筹码制造信息差反客为主')

  const mergedCompass = mergePlotCompassUpdate(
    { ...compassTrack, pinned: { shortTerm: 'st-n1', midTerm: null, longTerm: null } },
    sub,
    { scope: 'all', turn: 2, novelTotalUnits: bp2.units.length }
  )
  assert.equal(mergedCompass.novelRef.cursorUnit, 1, 'nextCursorUnit 越界时钳制为最后一个单元下标')
  assert.deepEqual(mergedCompass.novelRef.adaptedUnits, [0])
  assert.match(mergedCompass.novelRef.graftNote, /破庙对峙/)

  const pinnedCompass = readPlotCompass({ ...mergedCompass, pinned: { shortTerm: 'st-n1', midTerm: null, longTerm: null } })
  const body = plotCompassBodyText(pinnedCompass)
  assert.doesNotMatch(body, /夜雨暗卷|borrow|借假筹码制造信息差反客为主|单元 #/, '前台正文不得泄露参考小说书名、单元号或技巧标签')

  // 游标辅助函数
  const advanced = advanceNovelCursorOnComplete({ ...compassTrack.novelRef, cursorUnit: 0 }, 2)
  assert.equal(advanced.cursorUnit, 1)
  assert.deepEqual(advanced.adaptedUnits, [0])
  const clampedUpdate = applyNovelCursorUpdate(advanced, { nextCursorUnit: -5, markSkippedUnits: [0, 99] }, 2)
  assert.equal(clampedUpdate.cursorUnit, 0)
  assert.deepEqual(clampedUpdate.skippedUnits, [0])

  // 只读参考工具调用
  const inspectRes = JSON.parse(await executeNovelToolCall({
    call: { name: NOVEL_INSPECT_TOOL_NAME, arguments: { query: '断桥' } },
    blueprint: bp2
  }))
  assert.equal(inspectRes.ok, true)
  assert.equal(inspectRes.matched[0].chapterLabel, '雨夜断桥截杀')

  const excerptRes = JSON.parse(await executeNovelToolCall({
    call: { name: NOVEL_EXCERPT_TOOL_NAME, arguments: { startChunk: 0, count: 2 } },
    blueprint: bp2
  }))
  assert.equal(excerptRes.ok, true)
  assert.equal(excerptRes.chunks.length, 2)
  assert.match(excerptRes.warning, /严禁照搬原著/)
})

test('小说参考全链路 RPC：剧本库分批拆书、跨对话全局共享、粘贴拆书、多工具检索转译、游标更新与优雅降级', async () => {
  const { createScriptLibrary } = await import('../tavern-plugin/lib/domain/script-library.js')
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const runTaskCalls = []

  const sourcePath = 'materials/孤城谍影.txt'
  let bookChunks = Array.from({ length: 26 }, (_, order) => ({
    id: `chunk-${String(order + 1).padStart(5, '0')}`,
    order,
    text: `第${order + 1}段原著情报战剧情：角色顾沉在老钟表店用暗号试探对手，钟摆声倒计时逼近。`
  }))
  const scriptLibrary = createScriptLibrary({
    fileResources: { list: async () => [sourcePath] },
    readScript: async p => p === sourcePath
      ? { path: sourcePath, title: '孤城谍影.txt', sourceChars: 2600, chunkSize: 500, chunks: bookChunks }
      : undefined
  })

  const games = {
    g1: { chatId: 'c1', sessionId: 'g1', cardName: '林月', cardDesc: '民国暗桩' },
    g2: { chatId: 'c2', sessionId: 'g2', cardName: '白术', cardDesc: '修仙丹师' }
  }

  let analyzeCallCount = 0
  let compassToolTrace = []
  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    scriptLibrary,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => games[gid] ? { chatId: games[gid].chatId, sessionId: gid, cardPath: `cards/${gid}.json` } : null,
    readLatestSettledTurn: async gid => ({ chatId: games[gid]?.chatId, sessionId: gid, turn: 2, key: '2:0', text: '雨丝斜落石阶，对面的茶摊还亮着灯。' }),
    readPendingTurn: async gid => ({ chatId: games[gid]?.chatId, sessionId: gid, turn: 2, key: '2:0', text: '雨丝斜落石阶，对面的茶摊还亮着灯。' }),
    currentKey: async () => '2:0',
    readTurn: async gid => ({ chatId: games[gid]?.chatId, sessionId: gid, key: '2:0', turn: 2, rawText: '雨丝斜落石阶，对面的茶摊还亮着灯。', text: '雨丝斜落石阶，对面的茶摊还亮着灯。' }),
    readHistory: async () => [{ turn: 2, input: '推门进茶摊', rawText: '雨丝斜落石阶，对面的茶摊还亮着灯。', text: '雨丝斜落石阶，对面的茶摊还亮着灯。' }],
    readCard: async gid => ({ name: games[gid]?.cardName || '角色', description: games[gid]?.cardDesc || '' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      updateSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      runTaskCalls.push(input)
      if (input.tools.some(t => t.name === 'novel_blueprint_submit')) {
        analyzeCallCount++
        const isContinuation = /Incremental Continuation Batch/.test(input.prompt)
        await input.call('novel_blueprint_submit', {
          dna: {
            toneAndPacing: '暗流高压、倒计时逼近',
            conflictEngines: [isContinuation ? '双向暴露危机' : '暗号错位试探'],
            frictionPatterns: ['对手用反常沉默逼主角先露破绽'],
            twistTechniques: ['表面服软实则反手锁定退路'],
            arcStructure: '错位试探 → 定时反咬 → 破局撤离'
          },
          units: [
            {
              chapterLabel: isContinuation ? '真假身份对峙二番战' : '茶肆暗号试探交锋',
              scenePatterns: ['试探谈判'],
              dramaticCore: isContinuation
                ? '[施压者] 亮出第二枚物证逼迫 [主角方] 站队。'
                : '[主角方] 借错位暗号反测 [施压者] 是否真知内情。',
              conflictEngine: '信息不对称下的身份猜疑',
              frictionDesign: '[施压者] 故意留半句错漏反钓鱼，且外街巡哨正在合拢',
              twistOrPayoff: '借势把怀疑转移到第三方势力头上',
              chunkStart: isContinuation ? 16 : 0,
              chunkEnd: isContinuation ? 25 : 15
            }
          ],
          sourceEntities: ['顾沉', '老钟表店']
        })
        return { text: '', traceSessionId: `trace-analyze-${analyzeCallCount}` }
      }

      // 罗盘推演阶段：若挂载了小说参考只读工具，先检视与翻阅再提交
      if (input.tools.some(t => t.name === 'novel_blueprint_inspect')) {
        const r1 = JSON.parse(await input.call('novel_blueprint_inspect', { unitIndex: 0 }))
        const r2 = JSON.parse(await input.call('novel_excerpt_read', { startChunk: 0, count: 2 }))
        compassToolTrace.push({ inspected: r1.ok, excerptCount: r2.chunks?.length || 0 })
      }
      await input.call('plot_compass_submit', {
        playArchetypes: ['悬疑调查'],
        situationDigest: '雨夜茶摊，对方似在试探底细。',
        shortTerm: [
          {
            id: 'st-1', tag: '错位试探', title: '故意抛出半真半假的消息试探茶客', summary: '借信息差反向套出对方真实来意。',
            beats: [{ text: '反咬一口引出对方后手', turns: 2, friction: '茶客故意留半句错漏反钓鱼，街口更鼓渐近', doneWhen: '茶客露出口风承认在等人' }],
            novelTechnique: '借错位暗号钓鱼试探与倒计时施压',
            sourceHook: '顺轨改编'
          },
          { id: 'st-2', tag: '绕后查探', title: '借点茶之际查看后院动静', summary: '观察茶摊外围接应人手。', beats: [{ text: '试探后门动向', turns: 2, friction: '伙计紧盯柜台', doneWhen: '确认门外伏兵人数' }] }
        ],
        midTerm: [
          { id: 'mt-1', tag: '暗桩揭底', title: '顺线索反追幕后接头点', summary: '由茶摊顺藤摸瓜。', milestones: ['核对令牌', '反制接头人'] },
          { id: 'mt-2', tag: '借刀脱身', title: '把巡夜视线引向竞争势力', summary: '坐收渔利趁乱退场。', milestones: ['嫁祸风声', '安全撤离'] }
        ],
        longTerm: [
          { id: 'lt-1', tag: '执棋反杀', title: '反控整条情报暗网', vision: '成为暗线真正执棋人。' },
          { id: 'lt-n2', tag: '隐姓埋名', title: '销毁账册抽身远遁', vision: '了结旧账悄然退隐。' }
        ],
        ...(input.tools[0].parameters.properties.novelCursorUpdate
          ? {
              novelCursorUpdate: {
                nextCursorUnit: 1,
                markAdaptedUnits: [0],
                graftNote: '茶摊试探已承接第 1 单元，推进至第 2 单元对峙'
              }
            }
          : {})
      })
      return { text: '', traceSessionId: 'trace-compass-novel' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g1', enabled: true })
  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g2', enabled: true })

  // 1. 列出剧本库
  const srcRes = await pluginApi.callHandler('plot-compass:list-script-sources', {})
  assert.equal(srcRes.available, true)
  assert.deepEqual(srcRes.sources.map(s => s.path), [sourcePath])

  // 2. g1 从剧本库拆第一批（16/26 块，且因 >24 块携带全书抽样）
  const a1 = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'script',
    sourcePath,
    wait: true,
    bindToGame: true
  })
  assert.equal(a1.status, 'done')
  assert.equal(a1.blueprint.indexedChunks, 16)
  assert.equal(a1.blueprint.totalChunks, 26)
  assert.equal(a1.blueprint.units.length, 1)
  assert.match(runTaskCalls[0].prompt, /<book_wide_samples>/)

  // 同 hash 再次拆书自动复用不重耗模型
  const reused = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'script',
    sourcePath,
    wait: true
  })
  assert.equal(reused.reused, true)
  assert.equal(analyzeCallCount, 1)

  // 3. 续拆下一批（16..26）
  const cont = await pluginApi.callHandler('plot-compass:continue-novel', {
    gameId: 'g1',
    blueprintId: a1.blueprint.id,
    wait: true
  })
  assert.equal(cont.status, 'done')
  assert.equal(cont.blueprint.indexedChunks, 26)
  assert.equal(cont.blueprint.units.length, 2)

  // 4. g2 状态共享同一全局骨架，但默认未启用；g2 独立勾选启用顺轨模式
  const g2StateBefore = await pluginApi.callHandler('plot-compass:state', { gameId: 'g2' })
  assert.equal(g2StateBefore.novelBlueprints.length, 1)
  assert.equal(g2StateBefore.plotCompass.novelRef.enabled, false)

  await pluginApi.callHandler('plot-compass:set-novel-ref', {
    gameId: 'g2',
    blueprintId: a1.blueprint.id,
    enabled: true,
    mode: 'track_arc',
    weight: 'strong'
  })

  // 5. g2 推演：Agent 先调用 inspect 和 excerpt 只读工具，再提交路线和游标更新
  const g2Gen = await pluginApi.callHandler('plot-compass:generate', { gameId: 'g2', scope: 'all', wait: true })
  assert.equal(g2Gen.status, 'done')
  assert.deepEqual(compassToolTrace, [{ inspected: true, excerptCount: 2 }])
  assert.equal(g2Gen.plotCompass.shortTerm[0].novelTechnique, '借错位暗号钓鱼试探与倒计时施压')
  assert.equal(g2Gen.plotCompass.novelRef.cursorUnit, 1)
  assert.deepEqual(g2Gen.plotCompass.novelRef.adaptedUnits, [0])

  // 6. 粘贴小说片段拆书（校验过短报错 + 正常提交）
  await assert.rejects(
    pluginApi.callHandler('plot-compass:analyze-novel', {
      gameId: 'g1',
      sourceKind: 'paste',
      title: '过短片段',
      text: '不足两百字。',
      wait: true
    }),
    /至少需要 200 字/
  )
  const pasteBody = '黑夜风雪卷过山门，'.repeat(30)
  const pasteRes = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'paste',
    title: '山门风雪神回',
    text: pasteBody,
    wait: true
  })
  assert.equal(pasteRes.status, 'done')
  assert.equal(pasteRes.blueprint.sourceKind, 'paste')
  assert.equal('pasteChunks' in pasteRes.blueprint, false, '返回给客户端的视图已剥离 pasteChunks')

  // 7. 删除全局骨架后，g2 推演依然优雅降级成功（不会崩溃）
  const delRes = await pluginApi.callHandler('plot-compass:delete-novel', { blueprintId: a1.blueprint.id })
  assert.equal(delRes.removed, true)
  const g2GenAfterDelete = await pluginApi.callHandler('plot-compass:generate', { gameId: 'g2', scope: 'all', wait: true })
  assert.equal(g2GenAfterDelete.status, 'done')

  mounted.dispose()
})

test('顺轨改编自动闭环：节拍完成自动进游标与近末尾自动续拆、路线失效偏离嫁接、全新生成与全局模型并发保鲜', async () => {
  const { createScriptLibrary } = await import('../tavern-plugin/lib/domain/script-library.js')
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const genPrompts = []

  const sourcePath = 'materials/长卷试炼.txt'
  const bookChunks = Array.from({ length: 30 }, (_, order) => ({
    id: `chunk-${String(order + 1).padStart(5, '0')}`,
    order,
    text: `第${order + 1}段试炼原文内容。`
  }))
  const scriptLibrary = createScriptLibrary({
    fileResources: { list: async () => [sourcePath] },
    readScript: async p => p === sourcePath
      ? { path: sourcePath, title: '长卷试炼.txt', sourceChars: 3000, chunkSize: 500, chunks: bookChunks }
      : undefined
  })

  let currentTurn = 1
  let currentProse = '苏晚打开密匣确认了第一枚机关钥匙。'
  let progressOutcomeJson = JSON.stringify({
    completed: [{ key: 'shortTerm:st-1:0', evidence: '苏晚打开密匣确认了第一枚机关钥匙' }],
    lapsed: []
  })
  let analyzeBatchCount = 0

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    scriptLibrary,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g1' ? { chatId: 'c1', sessionId: 'g1', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: currentTurn, key: `${currentTurn}:0`, text: currentProse, source: currentProse, card: { path: 'cards/a.json', name: '苏晚' } }),
    readPendingTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: currentTurn, key: `${currentTurn}:0`, text: currentProse, source: currentProse, card: { path: 'cards/a.json', name: '苏晚' } }),
    currentKey: async () => `${currentTurn}:0`,
    readTurn: async () => ({ chatId: 'c1', sessionId: 'g1', key: `${currentTurn}:0`, turn: currentTurn, rawText: currentProse, text: currentProse, source: currentProse, card: { path: 'cards/a.json', name: '苏晚' } }),
    readHistory: async () => [{ turn: currentTurn, input: '试着开启密匣', rawText: currentProse, text: currentProse }],
    readCard: async () => ({ name: '苏晚', description: '旅人' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      updateSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      if (input.tools.some(t => t.name === 'novel_blueprint_submit')) {
        analyzeBatchCount++
        await input.call('novel_blueprint_submit', {
          dna: {
            toneAndPacing: '试炼递增',
            conflictEngines: ['机关解谜'],
            frictionPatterns: ['机关暗锁连锁反应'],
            twistTechniques: ['假门引真路'],
            arcStructure: '开门 → 闯关'
          },
          units: analyzeBatchCount === 1
            ? [
                { chapterLabel: '试炼第一重', scenePatterns: ['机关'], dramaticCore: '[主角方] 破解第一重机关。', conflictEngine: '限时解码', frictionDesign: '错一步即毒箭齐发', twistOrPayoff: '暗格弹出真钥', chunkStart: 0, chunkEnd: 7 },
                { chapterLabel: '试炼第二重', scenePatterns: ['陷阱'], dramaticCore: '[主角方] 穿越连环石室。', conflictEngine: '重力失衡', frictionDesign: '队友立场动摇不愿冒险垫后', twistOrPayoff: '利用坠石卡死机关', chunkStart: 8, chunkEnd: 15 }
              ]
            : [
                { chapterLabel: '试炼第三重', scenePatterns: ['boss战'], dramaticCore: '[主角方] 直面守关傀儡。', conflictEngine: '以弱博强', frictionDesign: '傀儡核心被多层护甲保护', twistOrPayoff: '共鸣声波震碎核心', chunkStart: 16, chunkEnd: 29 }
              ]
        })
        return { text: '', traceSessionId: `trace-b-${analyzeBatchCount}` }
      }

      genPrompts.push(input.prompt)
      await input.call('plot_compass_submit', {
        playArchetypes: ['副本闯关'],
        situationDigest: '推进下一幕试炼。',
        shortTerm: [
          { id: 'st-1', tag: '开锁', title: '破解密匣开启石门', summary: '开启第一道石门。', beats: [{ text: '确认密匣机关钥匙', turns: 2, friction: '暗锁随时可能反锁', doneWhen: '确认了第一枚机关钥匙' }] },
          { id: 'st-2', tag: '绕道', title: '绕道通风井', summary: '走暗道绕行。', beats: [{ text: '撬开铁栅', turns: 2, friction: '铁栅锈死易出声', doneWhen: '撬开井盖' }] }
        ],
        midTerm: [
          { id: 'mt-1', tag: '闯关', title: '贯通地下石室', summary: '打通整座秘境。', milestones: ['越过石室', '夺得核心'] },
          { id: 'mt-2', tag: '折返', title: '封印秘境撤离', summary: '毁掉入口离开。', milestones: ['封门', '脱身'] }
        ],
        longTerm: [
          { id: 'lt-1', tag: '登顶', title: '取得最终传承', vision: '继承试炼遗泽。' },
          { id: 'lt-2', tag: '归隐', title: '带走秘宝归隐', vision: '远走江湖。' }
        ]
      })
      return { text: '', traceSessionId: 'trace-g' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx, {
    llm: {
      async stream() {
        return progressOutcomeJson
      }
    }
  })

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g1', enabled: true })
  const analyzed = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'script',
    sourcePath,
    wait: true,
    bindToGame: true
  })
  await pluginApi.callHandler('plot-compass:set-novel-ref', {
    gameId: 'g1',
    blueprintId: analyzed.blueprint.id,
    enabled: true,
    mode: 'track_arc'
  })
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g1', scope: 'all', wait: true })
  await pluginApi.callHandler('plot-compass:pin', { gameId: 'g1', horizon: 'shortTerm', routeId: 'st-1' })

  // 1. 回合结算：今期路线全部达成 -> 游标从 0 进到 1（接近 2 个单元末尾），自动触发续拆（analyzeBatchCount 变为 2，单元数变为 3）并重推今期
  currentTurn = 2
  await pluginApi.turnSettled('g1')
  await new Promise(resolve => setTimeout(resolve, 60))

  const afterComplete = await pluginApi.callHandler('plot-compass:state', { gameId: 'g1' })
  assert.equal(afterComplete.plotCompass.novelRef.cursorUnit, 1)
  assert.deepEqual(afterComplete.plotCompass.novelRef.adaptedUnits, [0])
  assert.equal(analyzeBatchCount, 2, '游标接近末尾且原文未拆完时应自动续拆下一段')
  assert.equal(afterComplete.novelBlueprints[0].units.length, 3)

  // 2. 偏离失效触发：guidance 中应包含偏离嫁接指导
  currentTurn = 3
  currentProse = '你一脚踹塌了石门，直接奔向外部悬崖。'
  progressOutcomeJson = JSON.stringify({
    completed: [],
    lapsed: [{ horizon: 'shortTerm', routeId: 'st-1', reason: '玩家已踹塌石门离开密室' }]
  })
  await pluginApi.turnSettled('g1')
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.ok(genPrompts.some(p => /游标.*第 2 单元|偏离|嫁接/.test(p)), '偏离失效重推应携带顺轨嫁接指导')

  // 3. 全新生成（fresh: true）不丢失 novelRef，且修改全局模型不覆盖全局 novelBlueprints
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g1', scope: 'all', fresh: true, wait: true })
  await pluginApi.callHandler('plot-compass:set-model', { gameId: 'g1', model: 'foreground' })
  const afterModelAndFresh = await pluginApi.callHandler('plot-compass:state', { gameId: 'g1' })
  assert.equal(afterModelAndFresh.modelSelection, 'foreground')
  assert.equal(afterModelAndFresh.novelBlueprints.length, 1, '修改全局模型不得覆盖全局骨架库')
  assert.equal(afterModelAndFresh.plotCompass.novelRef.enabled, true, '全新生成保留小说参考绑定')
  assert.equal(afterModelAndFresh.plotCompass.novelRef.blueprintId, analyzed.blueprint.id)

  mounted.dispose()
})

test('剧情罗盘面板小说参考 UI：三页签保留原有问号、小说参考页签交互、游标控制与盲盒隐藏化用手法', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 4,
    scriptLibraryAvailable: true,
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '' },
    novelBlueprints: [
      {
        id: 'bp-ui-1',
        title: '孤城暗卷',
        sourceKind: 'script',
        sourcePath: 'materials/孤城暗卷.txt',
        sourceHash: 'deadbeef',
        sourceChars: 2000,
        totalChunks: 12,
        indexedChunks: 8,
        dna: {
          toneAndPacing: '暗流拉扯',
          conflictEngines: ['信息差反制'],
          frictionPatterns: ['对手留半句诱饵'],
          twistTechniques: ['反客为主'],
          arcStructure: '试探 → 反转'
        },
        units: [
          { index: 0, id: 'unit-1', chapterLabel: '雨夜茶摊试探', scenePatterns: ['试探'], dramaticCore: '借暗号摸底', conflictEngine: '猜疑', frictionDesign: '对方留错漏钓鱼', twistOrPayoff: '反将一军', chunkStart: 0, chunkEnd: 3 },
          { index: 1, id: 'unit-2', chapterLabel: '钟表店对峙', scenePatterns: ['对峙'], dramaticCore: '倒计时逼供', conflictEngine: '倒计时', frictionDesign: '外街巡哨逼近', twistOrPayoff: '脱身反控', chunkStart: 4, chunkEnd: 7 }
        ]
      }
    ],
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    plotCompass: {
      strength: 'guided',
      pace: 'natural',
      stalledTurns: 0,
      blindBox: false,
      customDirective: '',
      goal: { enabled: false, horizon: 'shortTerm', text: '' },
      novelRef: {
        enabled: true,
        blueprintId: 'bp-ui-1',
        mode: 'track_arc',
        weight: 'balanced',
        cursorUnit: 0,
        adaptedUnits: [],
        skippedUnits: [],
        graftNote: '已承接雨夜试探切口'
      },
      autoUpdateInterval: 0,
      maxRoutes: 4,
      playArchetypes: ['悬疑调查'],
      customArchetypes: [],
      situationDigest: '雨夜对峙。',
      shortTerm: [
        {
          id: 'st-1',
          tag: '套话',
          title: '以假情报钓鱼试探',
          summary: '顺势套出相手后手。',
          novelTechnique: '借错位暗号钓鱼试探',
          beats: [{ text: '抛出半真半假消息', turns: 2, friction: '对方先装傻反问', doneWhen: '对方露出口风', done: false }]
        }
      ],
      midTerm: [],
      longTerm: [],
      pinned: { shortTerm: 'st-1', midTerm: null, longTerm: null },
      archived: [],
      chatHistory: [],
      basedOnTurn: 4
    }
  }

  const calls = []
  const openPanelCalls = []
  let openPanelResult = true
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async openPanel(panelId, gameId) {
      openPanelCalls.push([panelId, gameId])
      return openPanelResult
    },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:list-script-sources') {
        return { available: true, sources: [{ path: 'materials/孤城暗卷.txt', title: '孤城暗卷.txt' }] }
      }
      if (name === 'plot-compass:set-novel-ref') {
        Object.assign(statePayload.plotCompass.novelRef, args)
        return { plotCompass: structuredClone(statePayload.plotCompass) }
      }
      if (name === 'plot-compass:analyze-novel') {
        return { status: 'running', blueprintId: 'bp-new' }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-novel' })) })

  // 1. 路线页展示 4 页签（路线 / 脑爆 / 小说 / 设置）、小说参考快捷栏及化用手法
  const tabLabels = [...host.querySelectorAll('button[role="tab"]')].map(b => b.textContent)
  assert.equal(tabLabels.some(t => t.startsWith('路线')), true)
  assert.equal(tabLabels.some(t => t.startsWith('脑爆')), true)
  assert.equal(tabLabels.some(t => t.startsWith('小说')), true)
  assert.equal(tabLabels.includes('设置'), true)
  assert.match(host.textContent, /📖 化用手法：借错位暗号钓鱼试探/)
  assert.match(host.textContent, /顺轨 #1\/2/)

  // 2. 切到「小说」页签：检验开关、游标微调、从剧本库拆书与粘贴片段表单
  const novelTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('小说'))
  await act(async () => { novelTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.textContent, /本局小说参考/)
  assert.match(host.textContent, /全局叙事骨架库/)
  assert.match(host.textContent, /雨夜茶摊试探/)

  // 点击「▶ 下一单元」微调游标
  const nextUnitBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '▶ 下一单元')
  assert.ok(nextUnitBtn)
  await act(async () => { nextUnitBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(calls.some(([name, args]) => name === 'plot-compass:set-novel-ref' && args.cursorUnit === 1))

  // 打开「+ 从剧本库拆书」触发列表加载
  const fromScriptBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '+ 从剧本库拆书')
  await act(async () => { fromScriptBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(calls.some(([name]) => name === 'plot-compass:list-script-sources'))
  assert.match(host.textContent, /孤城暗卷\.txt/)

  // 检验「前往剧本库 ↗」按钮跳转能力、切回可见自动刷新以及失败降级提示
  const scriptRegion = host.querySelector('[role="region"][aria-label="从剧本库拆书"]')
  assert.ok(scriptRegion)
  const goLibraryBtn = [...scriptRegion.querySelectorAll('button')].find(b => b.textContent === '前往剧本库 ↗')
  assert.ok(goLibraryBtn)
  await act(async () => { goLibraryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(openPanelCalls, [[mod.__test.PC_RESOURCES_TAB_ID, 'g-ui-novel']])

  const listCallsBefore = calls.filter(([name]) => name === 'plot-compass:list-script-sources').length
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-novel', visible: false })) })
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-novel', visible: true })) })
  const listCallsAfter = calls.filter(([name]) => name === 'plot-compass:list-script-sources').length
  assert.equal(listCallsAfter, listCallsBefore + 1)

  openPanelResult = false
  await act(async () => { goLibraryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.querySelector('[role="alert"]')?.textContent || '', /未能打开剧本库面板/)

  // 未提供 openPanel 的旧宿主不渲染跳转按钮
  const legacyUi = { callHost: ui.callHost }
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui: legacyUi, gameId: 'g-ui-novel-legacy' })) })
  const legacyNovelTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('小说'))
  await act(async () => { legacyNovelTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const legacyFromScriptBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '+ 从剧本库拆书')
  await act(async () => { legacyFromScriptBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const legacyRegion = host.querySelector('[role="region"][aria-label="从剧本库拆书"]')
  assert.equal([...legacyRegion.querySelectorAll('button')].some(b => b.textContent === '前往剧本库 ↗'), false)

  // 切回「路线」并验证盲盒遮罩隐藏 novelTechnique
  statePayload.plotCompass.blindBox = true
  const routesTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('路线'))
  await act(async () => { routesTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  // 触发状态重新读取（通过点选节拍或再点一次刷新态，直接重挂载一份验证初始 blindBox 即可）
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-novel-2' })) })
  assert.match(host.textContent, /盲盒防剧透已开启/)
  assert.doesNotMatch(host.textContent, /借错位暗号钓鱼试探/)

  await act(async () => { root.unmount() })
})

test('脑暴灵感助手流式输出：透传 onProgress、过滤未闭合思维链、推送工具调用状态并在结束后清空 chat-stream', async () => {
  const saved = new Map()
  const streamSnapshots = []
  let resolveRun = null

  const { createPlotCompassService } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass-service.js')
  const { PLOT_COMPASS_SUBMIT_TOOL_NAME } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  const service = createPlotCompassService({
    store: {
      async readGame(id) {
        return structuredClone(saved.get(id) || { enabled: true, compass: null, task: { status: 'idle', scope: 'all', error: '' } })
      },
      async updateGame(id, mutator) {
        const cur = structuredClone(saved.get(id) || { enabled: true, compass: null, task: { status: 'idle', scope: 'all', error: '' } })
        const next = await mutator(cur)
        if (next !== undefined) saved.set(id, structuredClone(next))
        return structuredClone(saved.get(id))
      }
    },
    contextReader: {
      async latestTurn() { return 3 },
      async load() {
        return {
          card: { name: '林照', description: '旧城守灯人' },
          playerName: '旅人',
          messages: [{ role: 'assistant', turn: 3, text: '雨夜钟声响起。' }],
          variables: {},
          posture: '',
          ledger: [],
          guides: [],
          worldbookEntries: [],
          constantWorldbookText: '',
          activatedWorldbookTitles: [],
          scriptWindow: null,
          basedOnTurn: 3
        }
      }
    },
    promptText: () => '',
    resolveModel: async () => ({ provider: 'mock', model: 'mock-1' }),
    onChatStream: (_gameId, snapshot) => {
      streamSnapshots.push(snapshot ? structuredClone(snapshot) : null)
    },
    async runAgent({ onProgress }) {
      assert.equal(typeof onProgress, 'function', '脑暴任务应向 runAgent 透传 onProgress')
      onProgress({ type: 'frame', frame: { type: 'start', attemptId: 'a1' } })
      // 先吐一段未闭合思考标签，再闭合并输出正文
      onProgress({ type: 'frame', frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'text-delta', index: 0, text: '<thought>先理顺人物动机' } } })
      onProgress({ type: 'frame', frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'text-delta', index: 0, text: '</thought>### 方向一\n- **雨夜设局**' } } })
      await new Promise(resolve => setTimeout(resolve, 75))
      onProgress({ type: 'frame', frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'tool-call-delta', index: 1, name: PLOT_COMPASS_SUBMIT_TOOL_NAME } } })
      await new Promise(resolve => { resolveRun = resolve })
      return { text: '### 方向一\n- **雨夜设局**' }
    }
  })

  const chatRes = await service.chat({ gameId: 'g-stream', message: '给一个雨夜反转思路' })
  assert.equal(chatRes.status, 'running')

  // 等一轮节流窗口，确认中途已经收到流式快照和工具状态
  await new Promise(resolve => setTimeout(resolve, 140))
  const nonNull = streamSnapshots.filter(Boolean)
  assert.ok(nonNull.length >= 1, '运行中应推送至少一次流式文本快照')
  assert.ok(nonNull.every(item => !/<thought>|先理顺人物动机/.test(item.text)), '流式快照不得泄露未闭合或已闭合的思维链')
  assert.ok(nonNull.some(item => item.text.includes('雨夜设局')), '流式快照应包含已生成的正文')
  assert.ok(nonNull.some(item => item.toolStatus === '正在更新路线卡片…'), '调用提交工具时应推送工具状态')

  const midState = service.viewState(saved.get('g-stream'), 'g-stream', 3, 'background')
  assert.ok(midState.chatStream && midState.chatStream.text.includes('雨夜设局'), 'viewState 应投影当前流式进度')

  // 结束任务后应清空 chat-stream 并写入正式历史
  resolveRun()
  await service.wait('g-stream')

  assert.equal(streamSnapshots.at(-1), null, '脑暴结束后应推送 null 清空流式态')
  const finalState = service.viewState(saved.get('g-stream'), 'g-stream', 3, 'background')
  assert.equal(finalState.chatStream, null)
  assert.equal(finalState.plotCompassTask.status, 'done')
  assert.equal(finalState.plotCompass.chatHistory.at(-1)?.role, 'assistant')
})

test('剧情罗盘面板脑暴流式 UI：通过 watchState(chat-stream) 实时渲染流式气泡，完成后平滑切换为正式消息', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const watchers = new Map()
  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 2,
    plotCompassTask: { status: 'running', scope: 'chat', error: '' },
    chatStream: null,
    plotCompass: {
      strength: 'guided',
      pace: 'natural',
      stalledTurns: 0,
      blindBox: false,
      customDirective: '',
      goal: { enabled: false, horizon: 'shortTerm', text: '' },
      autoUpdateInterval: 0,
      maxRoutes: 4,
      playArchetypes: [],
      customArchetypes: [],
      situationDigest: '雨夜对峙。',
      shortTerm: [],
      midTerm: [],
      longTerm: [],
      pinned: { shortTerm: '', midTerm: '', longTerm: '' },
      chatHistory: [
        { id: 'u-1', role: 'user', text: '来个反转点子', turn: 2, createdAt: 1000 }
      ],
      archived: [],
      basedOnTurn: 2,
      updatedAt: 1000
    }
  }

  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async callHost(name) {
      if (name === 'plot-compass:state') return { ok: true, ...structuredClone(statePayload) }
      return { ok: true }
    },
    watchState(_gameId, name, cb) {
      watchers.set(name, cb)
      return () => watchers.delete(name)
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-stream' })) })
  const brainstormTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('脑爆'))
  assert.ok(brainstormTab)
  await act(async () => { brainstormTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

  // 刚发起但尚未收到首字时，应显示流式占位气泡
  assert.ok(host.querySelector('.pc-chat-msg.is-streaming'), '脑暴运行中应显示流式气泡')
  assert.match(host.querySelector('.pc-chat-msg.is-streaming')?.textContent || '', /正在构思回复/)

  // 推送流式增量文本
  assert.equal(typeof watchers.get('chat-stream'), 'function', '面板应订阅 chat-stream 状态')
  await act(async () => {
    watchers.get('chat-stream')({ text: '### 反转提案\n- **借假传真**', toolStatus: '', updatedAt: 1100 })
  })
  const streamBubble = host.querySelector('.pc-chat-msg.is-streaming .pc-chat-bubble')
  assert.ok(streamBubble)
  assert.equal(streamBubble.querySelector('h4.pc-md-h3')?.textContent, '反转提案')
  assert.ok(streamBubble.querySelector('.pc-stream-cursor'), '流式输出中应显示光标指示')

  // 完成后推送 null 清空流式态，并推送正式消息
  statePayload.plotCompassTask = { status: 'done', scope: 'chat', error: '' }
  statePayload.plotCompass.chatHistory.push({
    id: 'a-1',
    role: 'assistant',
    text: '### 反转提案\n- **借假传真**',
    turn: 2,
    createdAt: 1200
  })
  await act(async () => {
    watchers.get('chat-stream')(null)
    watchers.get('compass')(structuredClone(statePayload))
  })
  assert.equal(host.querySelector('.pc-chat-msg.is-streaming'), null, '完成后流式气泡应消失')
  const finalAssistant = host.querySelector('.pc-chat-msg.is-assistant .pc-chat-bubble')
  assert.ok(finalAssistant)
  assert.equal(finalAssistant.querySelector('h4.pc-md-h3')?.textContent, '反转提案')

  await act(async () => { root.unmount() })
})

test('脑暴助手回复清洗与入库：剥离思维链但保留 Markdown 段落、标题与列表换行', async () => {
  const { cleanBrainstormReplyText } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const raw = [
    '<thinking>先分析当前僵局</thinking>',
    '结合当前**君主寝殿**的僵局，有两条切入线：',
    '',
    '---',
    '',
    '### 1. 缺席的“第四柱”',
    '* **切入依据**：账册里刚冒出异常款项。',
    '* **戏剧效果**：把 `shortTerm` 压力推向台面。',
    '<!-- 内部备注 -->',
    '',
    '> 提醒：注意 `<player_goal>` 约束。'
  ].join('\r\n')

  const cleaned = cleanBrainstormReplyText(raw)
  assert.doesNotMatch(cleaned, /先分析当前僵局|内部备注|<thinking>/)
  assert.match(cleaned, /结合当前\*\*君主寝殿\*\*的僵局，有两条切入线：\n\n---\n\n### 1\. 缺席的“第四柱”\n\* \*\*切入依据\*\*：/)
  assert.match(cleaned, /`shortTerm`/)
  assert.match(cleaned, /<player_goal>/)

  // 验证真实 plot-compass:chat RPC 入库保留多行 Markdown
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const settings = { disabled: [], replacements: {}, values: {} }

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g-md' ? { chatId: 'c-md', sessionId: 'g-md', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c-md', sessionId: 'g-md', turn: 5, key: '5:0', text: '寝殿烛火摇曳。' }),
    readPendingTurn: async () => ({ chatId: 'c-md', sessionId: 'g-md', turn: 5, key: '5:0', text: '寝殿烛火摇曳。' }),
    currentKey: async () => '5:0',
    readTurn: async () => ({ chatId: 'c-md', sessionId: 'g-md', key: '5:0', turn: 5, rawText: '寝殿烛火摇曳。', text: '寝殿烛火摇曳。', variables: {} }),
    readHistory: async () => [{ turn: 5, input: '查账', rawText: '寝殿烛火摇曳。', text: '寝殿烛火摇曳。' }],
    readCard: async () => ({ name: '卡米拉', description: '谋士' }),
    readPlayerName: async () => '主角',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    readPlayMaterial: async () => ({
      posture: '',
      guides: [],
      ledger: {},
      constantWorldbookText: '',
      worldbookEntries: [],
      activatedWorldbookTitles: [],
      scriptWindow: null
    }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => structuredClone(settings),
      updateSettings: async (_chatId, update) => { update(settings) }
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async () => ({ text: raw, traceSessionId: 'trace-md-1' })
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g-md', enabled: true })
  await pluginApi.callHandler('plot-compass:chat', { gameId: 'g-md', message: '挖掘未触发暗线', wait: true })
  const state = await pluginApi.callHandler('plot-compass:state', { gameId: 'g-md' })
  const assistantMsg = (state.plotCompass.chatHistory || []).find(m => m.role === 'assistant')
  assert.ok(assistantMsg, '应写入助手脑暴消息')
  assert.equal(assistantMsg.text.includes('\n### 1. 缺席的“第四柱”\n'), true, '助手脑暴回复必须保留标题与列表换行')
  assert.equal(assistantMsg.text.includes('\n* **切入依据**：'), true)
  assert.doesNotMatch(assistantMsg.text, /先分析当前僵局/)

  mounted.dispose()
})

test('剧情罗盘脑暴页签 Markdown 排版：多行结构渲染、旧版单行历史消息兼容还原与用户纯文本保真', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const normalMarkdown = [
    '结合当前**君主寝殿**的僵局，给出两条切口：',
    '',
    '---',
    '',
    '### 1. 缺席的“第四柱”',
    '* **切入依据**：暗账里出现异常垫付。',
    '  * **安雅**：负责寝殿熏香，容易想起细节。',
    '* **戏剧效果**：把 `shortTerm` 压力拉满。',
    '',
    '> 旁注：保持克制节奏。',
    '',
    '```',
    'stage: 1 -> 2',
    '```'
  ].join('\n')

  const legacyFlattened = '结合当前**君主寝殿**僵局，有两条暗线： --- ### 1. 缺席的“第四柱” * **切入依据**：世界书里“四柱”议事。 * **戏剧效果**：自然引出**黑曜石厅**的转场。 ### 2. 结构盲区 * **隐蔽伏笔**：借旧通道摸到窗台。 --- 另外提一嘴：现有 `shortTerm` 停留在上一场。'

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 59,
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    plotCompass: {
      strength: 'guided',
      pace: 'natural',
      stalledTurns: 0,
      blindBox: false,
      customDirective: '',
      goal: { enabled: false, horizon: 'shortTerm', text: '' },
      novelRef: { enabled: false, blueprintId: '', mode: 'craft', weight: 'balanced', cursorUnit: 0, adaptedUnits: [], skippedUnits: [], graftNote: '' },
      autoUpdateInterval: 0,
      maxRoutes: 4,
      playArchetypes: [],
      customArchetypes: [],
      situationDigest: '窄巷中灰枭头目被剑压门框。',
      shortTerm: [],
      midTerm: [],
      longTerm: [],
      pinned: { shortTerm: null, midTerm: null, longTerm: null },
      archived: [],
      chatHistory: [
        { id: 'u1', role: 'user', text: '帮我查 **未触发暗线**\n不要自动解析 # 标记', turn: 59, createdAt: 1 },
        { id: 'a1', role: 'assistant', text: normalMarkdown, turn: 59, createdAt: 2 },
        { id: 'a2', role: 'assistant', text: legacyFlattened, turn: 59, createdAt: 3 }
      ]
    }
  }

  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async callHost(name) {
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-md' })) })
  const brainstormTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('脑爆'))
  assert.ok(brainstormTab)
  await act(async () => { brainstormTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

  const userBubble = host.querySelector('.pc-chat-msg.is-user .pc-chat-bubble')
  assert.ok(userBubble)
  assert.equal(userBubble.querySelector('.pc-chat-md'), null, '用户气泡应保持纯文本不解析 Markdown')
  assert.equal(userBubble.textContent, '帮我查 **未触发暗线**\n不要自动解析 # 标记')

  const assistantBubbles = [...host.querySelectorAll('.pc-chat-msg.is-assistant .pc-chat-bubble')]
  assert.equal(assistantBubbles.length, 2)

  // 1) 标准多行 Markdown 渲染检查
  const b1 = assistantBubbles[0]
  assert.ok(b1.classList.contains('is-markdown'))
  assert.equal(b1.querySelectorAll('h4.pc-md-h3').length, 1)
  assert.equal(b1.querySelector('h4.pc-md-h3').textContent, '1. 缺席的“第四柱”')
  assert.equal(b1.querySelectorAll('hr.pc-md-hr').length, 1)
  assert.equal(b1.querySelectorAll('ul.pc-md-list > li').length, 3)
  assert.equal(b1.querySelectorAll('li.is-sub').length, 1)
  assert.equal(b1.querySelector('code.pc-md-code').textContent, 'shortTerm')
  assert.equal(b1.querySelector('blockquote.pc-md-quote').textContent, '旁注：保持克制节奏。')
  assert.equal(b1.querySelector('pre.pc-md-pre code').textContent, 'stage: 1 -> 2')
  assert.doesNotMatch(b1.textContent, /\*\*|###|```/)

  // 2) 旧版被压扁的单行历史消息也能自动恢复分段、标题、列表与粗体
  const b2 = assistantBubbles[1]
  assert.equal(b2.querySelectorAll('hr.pc-md-hr').length, 2)
  assert.equal(b2.querySelectorAll('h4.pc-md-h3').length, 2)
  assert.equal(b2.querySelectorAll('ul.pc-md-list > li').length, 3)
  assert.ok([...b2.querySelectorAll('strong')].some(el => el.textContent === '黑曜石厅'))
  assert.equal(b2.querySelector('code.pc-md-code').textContent, 'shortTerm')
  assert.doesNotMatch(b2.textContent, /\*\*|###|---/)

  await act(async () => { root.unmount() })
})

test('附加预设选项：规范化、偏好校验、RPC 预设目录与发送构建透传（关闭 / 跟随本局 / 指定预设）', async () => {
  const {
    emptyPlotCompass,
    applyPlotCompassPreferences,
    normalizePlotCompassAttachPreset
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  assert.equal(normalizePlotCompassAttachPreset(undefined), 'off')
  assert.equal(normalizePlotCompassAttachPreset(false), 'off')
  assert.equal(normalizePlotCompassAttachPreset('off'), 'off')
  assert.equal(normalizePlotCompassAttachPreset(true), 'game')
  assert.equal(normalizePlotCompassAttachPreset('game'), 'game')
  assert.deepEqual(normalizePlotCompassAttachPreset({ path: ' presets/director.json ' }), { path: 'presets/director.json' })
  assert.equal(normalizePlotCompassAttachPreset({ path: '   ' }), null)
  assert.equal(normalizePlotCompassAttachPreset('invalid-mode'), null)

  const base = emptyPlotCompass()
  assert.equal(base.attachPreset, 'off')
  const withGame = applyPlotCompassPreferences(base, { attachPreset: 'game' })
  assert.equal(withGame.attachPreset, 'game')
  const withCustom = applyPlotCompassPreferences(withGame, { attachPreset: { path: 'presets/custom.json' } })
  assert.deepEqual(withCustom.attachPreset, { path: 'presets/custom.json' })
  assert.throws(() => applyPlotCompassPreferences(withCustom, { attachPreset: 'bogus' }), /无效的附加预设配置/)

  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const runTaskCalls = []

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g-preset' ? { chatId: 'c-preset', sessionId: 'g-preset', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c-preset', sessionId: 'g-preset', turn: 1, key: '1:0', text: '暮色降临，茶馆灯火渐明。' }),
    readPendingTurn: async () => ({ chatId: 'c-preset', sessionId: 'g-preset', turn: 1, key: '1:0', text: '暮色降临，茶馆灯火渐明。' }),
    currentKey: async () => '1:0',
    readTurn: async () => ({ chatId: 'c-preset', sessionId: 'g-preset', key: '1:0', turn: 1, rawText: '暮色降临，茶馆灯火渐明。', text: '暮色降临，茶馆灯火渐明。' }),
    readHistory: async () => [{ turn: 1, input: '落座点茶', rawText: '暮色降临，茶馆灯火渐明。', text: '暮色降临，茶馆灯火渐明。' }],
    readCard: async () => ({ name: '苏晚', description: '剑客' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    presetCatalog: async () => ({
      presets: [
        { path: 'presets/default.json', title: '默认写作预设', phaseCounts: { front: 2, middle: 1, back: 1 } },
        { path: 'presets/director.json', title: '导演编剧预设', phaseCounts: { front: 3, middle: 0, back: 2 } }
      ],
      gamePresetPath: 'presets/default.json',
      gamePresetTitle: '默认写作预设'
    }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      updateSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      runTaskCalls.push(input)
      if (input.tools.some(t => t.name === 'plot_compass_submit') && input.system.includes('Plot Compass & Narrative Architect')) {
        await input.call('plot_compass_submit', {
          playArchetypes: ['悬疑调查'],
          situationDigest: '茶馆暗流涌动。',
          shortTerm: [
            { id: 'st-1', tag: '试探', title: '试探茶客来意', summary: '以言语试探。', beats: [{ text: '套出对方身份', turns: 2, friction: '对方守口如瓶', doneWhen: '对方露出口风' }] },
            { id: 'st-2', tag: '旁观', title: '按兵不动观察', summary: '留意四周动静。', beats: [{ text: '发现暗哨位置', turns: 2, friction: '视线受阻', doneWhen: '锁定二楼暗哨' }] }
          ],
          midTerm: [
            { id: 'mt-1', tag: '追查', title: '顺线追查幕后', summary: '查明幕后指使。', milestones: ['追踪暗号', '揭穿主谋'] },
            { id: 'mt-2', tag: '脱身', title: '借机脱身北上', summary: '避开锋芒。', milestones: ['摆脱盯梢', '安全离城'] }
          ],
          longTerm: [
            { id: 'lt-1', tag: '破局', title: '彻底掀翻棋局', vision: '掌控局面。' },
            { id: 'lt-2', tag: '隐退', title: '功成身退归隐', vision: '远离纷争。' }
          ]
        })
        return { text: '', traceSessionId: 'trace-p-gen' }
      }
      return { text: '可以借茶客袖口徽记作为切入点。', traceSessionId: 'trace-p-chat' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g-preset', enabled: true })

  // 1) 读取预设目录 RPC
  const catalogRes = await pluginApi.callHandler('plot-compass:preset-catalog', { gameId: 'g-preset' })
  assert.equal(catalogRes.ok, true)
  assert.equal(catalogRes.presets.length, 2)
  assert.equal(catalogRes.gamePresetPath, 'presets/default.json')
  assert.equal(catalogRes.gamePresetTitle, '默认写作预设')

  // 2) 默认关闭时显式禁用预设，避免继承宿主后台任务设置
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g-preset', scope: 'all', wait: true })
  assert.equal(runTaskCalls.at(-1).preset, 'off')

  // 3) 切换为跟随本局预设 -> 推演与脑暴均传 preset: 'game'
  const prefGame = await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g-preset', attachPreset: 'game' })
  assert.equal(prefGame.plotCompass.attachPreset, 'game')
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g-preset', scope: 'all', wait: true })
  assert.equal(runTaskCalls.at(-1).preset, 'game')
  await pluginApi.callHandler('plot-compass:chat', { gameId: 'g-preset', message: '给个反转思路', wait: true })
  assert.equal(runTaskCalls.at(-1).preset, 'game')

  // 4) 切换为指定预设 -> 传 preset: { path }
  const prefCustom = await pluginApi.callHandler('plot-compass:set-preferences', {
    gameId: 'g-preset',
    attachPreset: { path: 'presets/director.json' }
  })
  assert.deepEqual(prefCustom.plotCompass.attachPreset, { path: 'presets/director.json' })
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g-preset', scope: 'all', wait: true })
  assert.deepEqual(runTaskCalls.at(-1).preset, { path: 'presets/director.json' })

  // 5) 切回关闭
  const prefOff = await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g-preset', attachPreset: 'off' })
  assert.equal(prefOff.plotCompass.attachPreset, 'off')
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g-preset', scope: 'all', wait: true })
  assert.equal(runTaskCalls.at(-1).preset, 'off')

  mounted.dispose()
})

test('附加预设透传到 callModel：脑暴快捷建议与自动进度核对在开启预设时经 runTask 携带 preset', async () => {
  const { EventEmitter } = await import('node:events')
  const { createTavernPluginApi } = await import('../tavern-plugin/lib/plugin-api.js')
  const { apply: applyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/index.js')

  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const runTaskCalls = []
  const llmCalls = []
  const storyEvents = new EventEmitter()
  let currentTurn = 1

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g-preset-cm' ? { chatId: 'c-preset-cm', sessionId: 'g-preset-cm', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({
      chatId: 'c-preset-cm', sessionId: 'g-preset-cm', turn: currentTurn, key: `${currentTurn}:0`,
      text: '茶客压低声音透露自己奉巡察使之命而来。', source: '茶客压低声音透露自己奉巡察使之命而来。',
      card: { path: 'cards/a.json', name: '苏晚' }
    }),
    readPendingTurn: async () => ({
      chatId: 'c-preset-cm', sessionId: 'g-preset-cm', turn: currentTurn, key: `${currentTurn}:0`,
      text: '茶客压低声音透露自己奉巡察使之命而来。', source: '茶客压低声音透露自己奉巡察使之命而来。',
      card: { path: 'cards/a.json', name: '苏晚' }
    }),
    currentKey: async (_sid, t) => `${t || currentTurn}:0`,
    readTurn: async (_sid, t) => ({
      chatId: 'c-preset-cm', sessionId: 'g-preset-cm', key: `${t || currentTurn}:0`, turn: t || currentTurn,
      rawText: '茶客压低声音透露自己奉巡察使之命而来。', text: '茶客压低声音透露自己奉巡察使之命而来。',
      source: '茶客压低声音透露自己奉巡察使之命而来。',
      card: { path: 'cards/a.json', name: '苏晚' }
    }),
    readHistory: async () => Array.from({ length: currentTurn }, (_, idx) => ({
      turn: idx + 1,
      input: idx === 0 ? '落座点茶' : `继续试探第${idx + 1}回合`,
      rawText: '茶客压低声音透露自己奉巡察使之命而来。',
      text: '茶客压低声音透露自己奉巡察使之命而来。'
    })),
    readCard: async () => ({ name: '苏晚', description: '剑客' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      updateSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      runTaskCalls.push(input)
      if (input.tools.some(t => t.name === 'plot_compass_submit')) {
        await input.call('plot_compass_submit', {
          playArchetypes: ['悬疑调查'],
          situationDigest: '茶馆暗流涌动。',
          shortTerm: [
            { id: 'st-1', tag: '试探', title: '试探茶客来意', summary: '以言语试探。', beats: [{ text: '套出对方身份', turns: 2, friction: '对方守口如瓶', doneWhen: '对方露出口风' }] },
            { id: 'st-2', tag: '旁观', title: '按兵不动观察', summary: '留意四周动静。', beats: [{ text: '发现暗哨位置', turns: 2, friction: '视线受阻', doneWhen: '锁定二楼暗哨' }] }
          ],
          midTerm: [
            { id: 'mt-1', tag: '追查', title: '顺线追查幕后', summary: '查明幕后指使。', milestones: ['追踪暗号', '揭穿主谋'] },
            { id: 'mt-2', tag: '脱身', title: '借机脱身北上', summary: '避开锋芒。', milestones: ['摆脱盯梢', '安全离城'] }
          ],
          longTerm: [
            { id: 'lt-1', tag: '破局', title: '彻底掀翻棋局', vision: '掌控局面。' },
            { id: 'lt-2', tag: '隐退', title: '功成身退归隐', vision: '远离纷争。' }
          ]
        })
        return { text: '', traceSessionId: 'trace-cm-gen' }
      }
      if (input.system.includes('story-beat progress')) {
        return {
          text: JSON.stringify({
            completed: [{ key: 'shortTerm:st-1:0', evidence: '透露自己奉巡察使之命而来' }],
            lapsed: []
          }),
          traceSessionId: 'trace-cm-progress'
        }
      }
      return {
        text: JSON.stringify({
          suggestions: [
            { label: '🔍 追问巡察使密令', message: '借茶客松口的机会追问巡察使到底给了什么密令' },
            { label: '⚡ 故意打翻茶杯试探暗哨', message: '用意外动静引出二楼暗哨的真实反应' }
          ]
        }),
        traceSessionId: 'trace-cm-sug'
      }
    }
  })

  const mockLlm = {
    async stream(req) {
      llmCalls.push(req)
      if (req.system.includes('story-beat progress')) {
        return JSON.stringify({ completed: [], lapsed: [] })
      }
      return JSON.stringify({
        suggestions: [
          { label: '🍵 先听茶客说下去', message: '按兵不动先听完茶客的话' }
        ]
      })
    }
  }

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx, { llm: mockLlm })

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g-preset-cm', enabled: true })
  await pluginApi.callHandler('plot-compass:generate', { gameId: 'g-preset-cm', scope: 'all', wait: true })
  const runTaskCountAfterGen = runTaskCalls.length

  // 1) attachPreset: 'off' 时，脑暴建议与自动进度核对保持直连 runtimeLlm，不走 runTask
  const sugOff = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-preset-cm', force: true })
  assert.equal(sugOff.status, 'done')
  assert.equal(llmCalls.length, 1)
  assert.equal(runTaskCalls.length, runTaskCountAfterGen)

  currentTurn = 2
  await pluginApi.turnSettled('g-preset-cm')
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(llmCalls.length, 2)
  assert.equal(runTaskCalls.length, runTaskCountAfterGen)

  // 2) 开启 attachPreset: 'game' 后，脑暴快捷建议改为走 runTask 并携带 preset: 'game'
  await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g-preset-cm', attachPreset: 'game' })
  const sugGame = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-preset-cm', force: true })
  assert.equal(sugGame.status, 'done')
  assert.equal(sugGame.suggestions.items[0].label, '🔍 追问巡察使密令')
  assert.equal(llmCalls.length, 2)
  assert.equal(runTaskCalls.at(-1).preset, 'game')

  // 3) 开启 attachPreset: 'game' 后，回合结算的自动进度核对也走 runTask 并携带 preset: 'game'
  currentTurn = 3
  await pluginApi.turnSettled('g-preset-cm')
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(llmCalls.length, 2)
  assert.equal(runTaskCalls.at(-1).preset, 'game')
  assert.match(runTaskCalls.at(-1).system, /story-beat progress/)
  const stateAfterProgress = await pluginApi.callHandler('plot-compass:state', { gameId: 'g-preset-cm' })
  assert.equal(stateAfterProgress.plotCompass.shortTerm[0].beats[0].done, true)

  // 4) 切换为指定预设 { path } 时，脑暴建议同样携带 { path }
  await pluginApi.callHandler('plot-compass:set-preferences', {
    gameId: 'g-preset-cm',
    attachPreset: { path: 'presets/director.json' }
  })
  const sugCustom = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-preset-cm', force: true })
  assert.equal(sugCustom.status, 'done')
  assert.deepEqual(runTaskCalls.at(-1).preset, { path: 'presets/director.json' })

  // 无法直连模型时，切回关闭也必须在 runTask 中显式禁用预设。
  delete mockLlm.stream
  await pluginApi.callHandler('plot-compass:set-preferences', { gameId: 'g-preset-cm', attachPreset: 'off' })
  const sugFallback = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-preset-cm', force: true })
  assert.equal(sugFallback.status, 'done')
  assert.equal(runTaskCalls.at(-1).preset, 'off')

  mounted.dispose()
})

test('设置页 UI：附加预设支持关闭 / 跟随本局 / 指定预设切换与下拉选择', async () => {
  const { emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const { JSDOM } = await import('jsdom')
  const React = (await import('react')).default
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const fs = await import('node:fs/promises')
  const vm = await import('node:vm')

  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  let captured = null
  dom.window.__ModuleLoader__ = {
    load(def) { captured = def }
  }
  const source = await fs.readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, { window: dom.window, document: dom.window.document, console })
  const mod = captured.factory(id => id === 'react' ? React : null)

  let currentAttachPreset = 'off'
  const prefCalls = []
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async callHost(name, args) {
      if (name === 'plot-compass:state') {
        return {
          ok: true,
          enabled: true,
          modelSelection: 'background',
          latestAssistantTurn: 1,
          plotCompass: { ...emptyPlotCompass(), attachPreset: currentAttachPreset },
          plotCompassTask: { status: 'idle', scope: 'all', error: '' }
        }
      }
      if (name === 'plot-compass:preset-catalog') {
        return {
          ok: true,
          presets: [
            { path: 'presets/default.json', title: '默认预设', phaseCounts: { front: 1, middle: 1, back: 1 } },
            { path: 'presets/director.json', title: '导演预设', phaseCounts: { front: 2, middle: 0, back: 1 } }
          ],
          gamePresetPath: 'presets/default.json',
          gamePresetTitle: '默认预设'
        }
      }
      if (name === 'plot-compass:set-preferences') {
        prefCalls.push(args)
        if (args.attachPreset !== undefined) currentAttachPreset = args.attachPreset
        return { ok: true, plotCompass: { ...emptyPlotCompass(), attachPreset: currentAttachPreset } }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-preset' })) })
  const settingsTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('设置'))
  assert.ok(settingsTab)
  await act(async () => { settingsTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

  const presetGroup = host.querySelector('[aria-label="剧情罗盘附加预设"]')
  assert.ok(presetGroup, '设置页应渲染「附加预设」选项组')
  const presetBtns = [...presetGroup.querySelectorAll('button')]
  assert.deepEqual(presetBtns.map(b => b.textContent), ['关闭', '跟随本局', '指定预设'])

  // 切换到「跟随本局」
  await act(async () => { presetBtns[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(prefCalls.at(-1).attachPreset, 'game')
  assert.match(host.textContent, /当前对局预设：默认预设/)

  // 切换到「指定预设」并选择「导演预设」
  await act(async () => { presetBtns[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const select = host.querySelector('select[aria-label="选择剧情罗盘附加预设"]')
  assert.ok(select, '点击「指定预设」后应显示预设下拉选择器')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set
    setter.call(select, 'presets/director.json')
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.equal(prefCalls.at(-1).attachPreset?.path, 'presets/director.json')

  await act(async () => { root.unmount() })
})

test('脑暴实时预测建议域逻辑：标签提取、流式清洗、宽松 JSON 解析与上下文指纹', async () => {
  const {
    buildBrainstormSuggestionContextKey,
    buildPlotCompassSuggestionsPrompt,
    cleanBrainstormReplyText,
    emptyPlotCompass,
    extractBrainstormSuggestionsFromReply,
    parseBrainstormSuggestionsResponse
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  const rawReply = [
    '### 反转提案',
    '* **反转二**：窗台撬痕来自第三方密探。',
    '* **反转三**：书吏咬出安雅的印签。',
    '',
    '<brainstorm_suggestions>',
    JSON.stringify({
      suggestions: [
        { label: '⚡ 反转二+三揉合', text: '把第三方密探和安雅印签被盗揉合进{{char}}的调查里' },
        { label: '⚖️ 强保安雅的代价', text: '如果{{user}}坚持保下安雅，维斯佩拉会如何反制？' },
        { label: '⚡ 反转二+三揉合', text: '重复项应被去重' },
        { label: '🔍 深挖湿青苔真凶', text: '顺着湿青苔锁定究竟是德拉科尼斯还是索尔梅林密探' },
        { label: '✨ 按反转三落盘今期', text: '就按反转三方向把今期路线重做成贴合当前寝殿局势的新版本' },
        { label: '多余第5条', text: '超过4条应被截断' }
      ]
    }),
    '</brainstorm_suggestions>'
  ].join('\n')

  const extracted = extractBrainstormSuggestionsFromReply(rawReply, {
    card: { name: '卡米拉' },
    playerName: '主角'
  })
  assert.equal(extracted.length, 4)
  assert.equal(extracted[0].label, '⚡ 反转二+三揉合')
  assert.equal(extracted[0].text, '把第三方密探和安雅印签被盗揉合进卡米拉的调查里')
  assert.equal(extracted[1].text, '如果主角坚持保下安雅，维斯佩拉会如何反制？')
  assert.equal(extracted[3].label, '✨ 按反转三落盘今期')

  const cleaned = cleanBrainstormReplyText(rawReply)
  assert.doesNotMatch(cleaned, /brainstorm_suggestions|反转二\+三揉合/)
  assert.match(cleaned, /### 反转提案\n\* \*\*反转二\*\*/)

  const unclosedCleaned = cleanBrainstormReplyText('可见内容。\n<brainstorm_suggestions>{"suggestions":[')
  assert.equal(unclosedCleaned, '可见内容。')

  const parsedStandalone = parseBrainstormSuggestionsResponse([
    '<thinking>先分析当前寝殿局势</thinking>',
    '```json',
    '[{"label":"🗝️ 借熏香反查书吏","text":"让安雅当场指出熏香异常，反咬矮胖书吏栽赃"}]',
    '```'
  ].join('\n'))
  assert.equal(parsedStandalone.length, 1)
  assert.equal(parsedStandalone[0].label, '🗝️ 借熏香反查书吏')

  const compass = {
    ...emptyPlotCompass(),
    basedOnTurn: 59,
    situationDigest: '窄巷中灰枭头目被剑压门框。',
    shortTerm: [{ id: 'st-1', tag: '查内鬼', title: '查封内廷熏香账', summary: '顺藤摸瓜查印签', beats: [{ text: '逼问书吏', done: false }] }],
    chatHistory: [{ id: 'm-1', role: 'assistant', text: '给出三条反转方向。', turn: 59, createdAt: 1 }]
  }
  const keyBase = buildBrainstormSuggestionContextKey(compass, { latestTurn: 59, focusedRoute: null })
  const keyTurn60 = buildBrainstormSuggestionContextKey(compass, { latestTurn: 60, focusedRoute: null })
  const keyFocused = buildBrainstormSuggestionContextKey(compass, { latestTurn: 59, focusedRoute: { horizon: 'shortTerm', routeId: 'st-1' } })
  assert.notEqual(keyBase, keyTurn60)
  assert.notEqual(keyBase, keyFocused)

  const prompt = buildPlotCompassSuggestionsPrompt({
    card: { name: '卡米拉', description: '宫廷谋士' },
    messages: [{ role: 'assistant', turn: 59, text: '书吏颤抖着供出了安雅的印签。' }],
    compass,
    focusedRoute: { horizon: 'shortTerm', routeId: 'st-1' },
    previousLabels: ['⚖️ 强保安雅的代价']
  })
  assert.match(prompt, /<focused_route>[\s\S]*查封内廷熏香账/)
  assert.match(prompt, /<brainstorm_conversation>[\s\S]*给出三条反转方向/)
  assert.match(prompt, /<avoid_previous_suggestions>[\s\S]*强保安雅的代价/)
})

test('脑暴实时预测建议全链路 RPC：流式隐匿建议块、随回复落盘、命中缓存、聚焦路线预测与换一批', async () => {
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const settings = { disabled: [], replacements: {}, values: {} }
  const chatStreamEvents = []
  const llmCalls = []
  let suggestRound = 0

  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g-sug' ? { chatId: 'c-sug', sessionId: 'g-sug', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c-sug', sessionId: 'g-sug', turn: 59, key: '59:0', text: '书吏颤抖着交出了安雅的印签。' }),
    readPendingTurn: async () => ({ chatId: 'c-sug', sessionId: 'g-sug', turn: 59, key: '59:0', text: '书吏颤抖着交出了安雅的印签。' }),
    currentKey: async () => '59:0',
    readTurn: async () => ({ chatId: 'c-sug', sessionId: 'g-sug', key: '59:0', turn: 59, rawText: '书吏颤抖着交出了安雅的印签。', text: '书吏颤抖着交出了安雅的印签。', variables: {} }),
    readHistory: async () => [{ turn: 59, input: '审问书吏', rawText: '书吏颤抖着交出了安雅的印签。', text: '书吏颤抖着交出了安雅的印签。' }],
    readCard: async () => ({ name: '卡米拉', description: '宫廷谋士' }),
    readPlayerName: async () => '主角',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    readPlayMaterial: async () => ({
      posture: '寝殿内气氛紧绷',
      guides: [],
      ledger: { location: '君主寝殿', npcs: [{ name: '安雅', condition: '紧张' }], items: [{ name: '内廷印签', desc: '' }] },
      constantWorldbookText: '',
      worldbookEntries: [{ title: '德拉科尼斯密探网', keys: ['密探'], constant: false, content: '潜伏于王都外城的暗桩网络，擅长借窗台青苔传信。' }],
      activatedWorldbookTitles: [],
      scriptWindow: null
    }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => structuredClone(settings),
      updateSettings: async (_chatId, update) => { update(settings) }
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: (sessionId, owner, stateName) => {
      if (stateName === 'chat-stream') {
        void pluginApi.pluginState(sessionId, owner, stateName).then(snap => {
          if (snap) chatStreamEvents.push(structuredClone(snap))
        })
      }
    },
    runTask: async input => {
      // 区分脑暴主对话（带 tools）与轻量 callModel 回退（无 tools）
      if (Array.isArray(input.tools) && input.tools.length > 0) {
        const chunks = [
          '### 反转三：矛头指向安雅\n书吏攀咬安雅印签。\n\n<brain',
          'storm_suggestions>{"suggestions":[',
          '{"label":"⚖️ 强保安雅的代价","text":"如果主角当场护下安雅，维斯佩拉和塔洛斯会怎么反制？"},',
          '{"label":"✨ 按反转三落盘今期","text":"就定反转三方向，直接把今期路线重做成寝殿审讯新版本"}',
          ']}</brainstorm_suggestions>'
        ]
        input.onProgress?.({ type: 'frame', frame: { type: 'start', attemptId: 'att-sug-1' } })
        for (const chunk of chunks) {
          input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'att-sug-1', chunk: { type: 'text-delta', index: 0, text: chunk } } })
          await new Promise(resolve => setTimeout(resolve, 65))
        }
        return { text: chunks.join(''), traceSessionId: 'trace-sug-1' }
      }
      llmCalls.push(input)
      suggestRound += 1
      if (suggestRound === 1) {
        return {
          text: JSON.stringify({
            suggestions: [
              { label: '🔍 查德拉科尼斯密探', text: '把窗台湿青苔和德拉科尼斯密探网连起来做成反转' },
              { label: '🎭 试探卡米拉立场', text: '分析卡米拉此刻隐瞒了什么关于内廷印签的真相' }
            ]
          })
        }
      }
      return {
        text: JSON.stringify({
          suggestions: [
            { label: '🔥 假意扣押安雅钓内鬼', text: '顺水推舟假装扣押安雅，引真正偷印签的内鬼露出马脚' }
          ]
        })
      }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g-sug', enabled: true })

  // 1) 无对话时直接请求实时预测建议
  const firstPred = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-sug' })
  assert.equal(firstPred.status, 'done')
  assert.equal(firstPred.suggestions.items.length, 2)
  assert.equal(firstPred.suggestions.items[0].label, '🔍 查德拉科尼斯密探')
  assert.equal(llmCalls.length, 1)

  // 2) 同一上下文再次请求直接命中缓存，不重复调用模型
  const cachedPred = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-sug' })
  assert.equal(cachedPred.status, 'cached')
  assert.equal(llmCalls.length, 1)

  // 3) force: true 换一批：携带历史标签避免重复
  const refreshedPred = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-sug', force: true })
  assert.equal(refreshedPred.status, 'done')
  assert.equal(refreshedPred.suggestions.items[0].label, '🔥 假意扣押安雅钓内鬼')
  assert.equal(llmCalls.length, 2)
  assert.match(llmCalls[1].prompt, /<avoid_previous_suggestions>[\s\S]*查德拉科尼斯密探/)

  // 4) 发起脑暴对话：流式输出绝不泄露 <brain 或 <brainstorm_suggestions>，结束后随回复同步落盘最新建议
  await pluginApi.callHandler('plot-compass:chat', { gameId: 'g-sug', message: '帮我加一个反转', wait: true })
  assert.ok(chatStreamEvents.length > 0)
  for (const ev of chatStreamEvents) {
    assert.doesNotMatch(ev.text, /<brain|brainstorm_suggestions|强保安雅的代价/, '流式输出不得泄露内部建议标签或 JSON')
  }
  const stateAfterChat = await pluginApi.callHandler('plot-compass:state', { gameId: 'g-sug' })
  const lastAssistant = stateAfterChat.plotCompass.chatHistory.at(-1)
  assert.equal(lastAssistant.role, 'assistant')
  assert.doesNotMatch(lastAssistant.text, /brainstorm_suggestions/)
  assert.equal(stateAfterChat.plotCompass.brainstormSuggestions.items.length, 2)
  assert.equal(stateAfterChat.plotCompass.brainstormSuggestions.items[0].label, '⚖️ 强保安雅的代价')

  // 5) 紧接再查 suggest-brainstorm 直接命中随回复落盘的建议，零额外模型调用
  const afterChatPred = await pluginApi.callHandler('plot-compass:suggest-brainstorm', { gameId: 'g-sug' })
  assert.equal(afterChatPred.status, 'cached')
  assert.equal(afterChatPred.suggestions.items[0].label, '⚖️ 强保安雅的代价')
  assert.equal(llmCalls.length, 2)

  // 6) 清空对话同时清空已缓存建议
  const cleared = await pluginApi.callHandler('plot-compass:clear-chat', { gameId: 'g-sug' })
  assert.equal(cleared.plotCompass.brainstormSuggestions.items.length, 0)

  mounted.dispose()
})

test('剧情罗盘面板脑暴实时预测 UI：自动拉取、流式/回复无缝同步、手动换一批与失败降级', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { buildBrainstormSuggestionContextKey, emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const watchers = new Map()
  const suggestCalls = []
  const chatCalls = []
  let resolveFirstSuggest = null
  let suggestCount = 0

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 59,
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    plotCompass: {
      ...emptyPlotCompass(),
      basedOnTurn: 59,
      situationDigest: '窄巷中灰枭头目被剑压门框。',
      shortTerm: [
        { id: 'st-1', tag: '查内鬼', title: '查封内廷熏香账', summary: '顺藤摸瓜查印签', beats: [{ text: '逼问书吏', done: false }] }
      ]
    }
  }

  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    watchState(_gid, name, cb) {
      watchers.set(name, cb)
      return () => watchers.delete(name)
    },
    async callHost(name, args) {
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:suggest-brainstorm') {
        suggestCalls.push(args)
        suggestCount += 1
        const key = buildBrainstormSuggestionContextKey(statePayload.plotCompass, {
          latestTurn: statePayload.latestAssistantTurn,
          focusedRoute: args.focusedRoute || null
        })
        if (suggestCount === 1) {
          return await new Promise(resolve => { resolveFirstSuggest = () => resolve({
            ok: true,
            status: 'done',
            suggestions: {
              contextKey: key,
              updatedAt: 1000,
              items: [
                { label: '⚖️ 强保安雅的代价', text: '如果主角当场护下安雅，维斯佩拉会如何反制？' },
                { label: '🔍 深挖湿青苔真凶', text: '追查窗台湿青苔究竟属于哪方密探' }
              ]
            }
          }) })
        }
        return {
          ok: true,
          status: 'done',
          suggestions: {
            contextKey: key,
            updatedAt: 2000,
            items: [
              { label: '🔥 假意扣押钓内鬼', text: '顺水推舟假意扣押安雅引出真正偷印签之人' }
            ]
          }
        }
      }
      if (name === 'plot-compass:chat') {
        chatCalls.push(args)
        return { ok: true, status: 'running', scope: 'chat' }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)

  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-sug' })) })
  assert.equal(suggestCalls.length, 0, '停留在路线页时不应提前触发脑暴预测')

  // 切到脑爆页签：立即自动请求预测并展示加载态
  const brainstormTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('脑爆'))
  await act(async () => { brainstormTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(suggestCalls.length, 1)
  assert.equal(suggestCalls[0].force, false)
  assert.match(host.querySelector('.pc-quick-status')?.textContent || '', /正在结合当前局势实时预测建议/)

  // 预测返回后渲染实时预测芯片
  await act(async () => { resolveFirstSuggest() })
  const chips1 = [...host.querySelectorAll('button.pc-quick-chip.is-predicted')]
  assert.deepEqual(chips1.map(b => b.textContent), ['⚖️ 强保安雅的代价', '🔍 深挖湿青苔真凶'])
  assert.equal(chips1[0].getAttribute('title'), '如果主角当场护下安雅，维斯佩拉会如何反制？')

  // 点击芯片直接发送其预测的完整提问文本
  await act(async () => { chips1[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(chatCalls.length, 1)
  assert.equal(chatCalls[0].message, '如果主角当场护下安雅，维斯佩拉会如何反制？')

  // 点击「↻」换一批：force: true 并立即替换芯片
  const refreshBtn = host.querySelector('button.pc-quick-refresh')
  assert.ok(refreshBtn)
  await act(async () => { refreshBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(suggestCalls.length, 2)
  assert.equal(suggestCalls[1].force, true)
  const chips2 = [...host.querySelectorAll('button.pc-quick-chip.is-predicted')]
  assert.deepEqual(chips2.map(b => b.textContent), ['🔥 假意扣押钓内鬼'])

  // 收到带随回复落盘建议的新消息时直接展示新建议，零额外 suggest-brainstorm 调用
  statePayload.plotCompass.chatHistory.push({ id: 'a-live-1', role: 'assistant', text: '这是新的脑暴方案。', turn: 59, createdAt: 3000 })
  const piggyKey = buildBrainstormSuggestionContextKey(statePayload.plotCompass, { latestTurn: 59, focusedRoute: null })
  statePayload.plotCompass.brainstormSuggestions = {
    contextKey: piggyKey,
    updatedAt: 3000,
    items: [
      { label: '✨ 立刻落盘今期路线', text: '按刚才这套新方案直接更新今期路线' }
    ]
  }
  await act(async () => { watchers.get('compass')(structuredClone(statePayload)) })
  assert.equal(suggestCalls.length, 2, '回复已附带匹配上下文的实时建议时不应重复发预测 RPC')
  const chips3 = [...host.querySelectorAll('button.pc-quick-chip.is-predicted')]
  assert.deepEqual(chips3.map(b => b.textContent), ['✨ 立刻落盘今期路线'])

  await act(async () => { root.unmount() })
})

test('小说参考增强：多批连续拆书、粘贴全拆、自定义起始块、DNA 演进合并与脱敏技法直通正文/候选项', async () => {
  const { createScriptLibrary } = await import('../tavern-plugin/lib/domain/script-library.js')
  const {
    buildNovelBodyGuidance,
    buildNovelCandidateGuidance,
    mergeNovelBlueprintBatch,
    parseNovelBlueprintSubmission
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/novel-reference.js')
  const {
    applyPlotCompassNovelRef,
    plotCompassBodyText,
    plotCompassCandidateText
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  // 1. 新增技法字段解析、续拆 DNA 演进与脱敏正文/候选项直通
  const b1 = parseNovelBlueprintSubmission({
    dna: {
      toneAndPacing: '冷峻克制，三拍一转折的暗流博弈节奏。',
      proseCraft: '善用茶盏微颤与窗外雨声衬托角色暗流试探，短句切镜制造压迫。',
      dialoguePatterns: ['绝不正面答复试探，以反问引对手先亮底牌'],
      pacingSignature: '每两轮抛一处异常细节，高潮前先给局部甜头再亮代价。',
      conflictEngines: ['信息差反制'],
      frictionPatterns: ['盟友各自隐瞒底牌'],
      twistTechniques: ['先抑后扬反客为主'],
      arcStructure: '试探入局 → 暗线反咬'
    },
    units: [{
      chapterLabel: '密室试探',
      scenePatterns: ['谈判'],
      dramaticCore: '[隐忍破局者] 借假筹码试探 [笑面施压者] 的真实底线。',
      conflictEngine: '信息差博弈',
      frictionDesign: '[笑面施压者] 早已封住退路并设下倒计时',
      beatProgression: ['笑脸抛饵试探', '对手留半句错漏反钓鱼', '借外部倒计时逼出条件'],
      sceneCraft: '故意在关键人名上念错半字观察对手眼神停顿（涉及顾沉与夜雨秘卷测试过滤）',
      twistOrPayoff: '反手拿捏对方把柄',
      chunkStart: 0,
      chunkEnd: 15
    }],
    sourceEntities: ['顾沉', '天机阁']
  }, { startIndex: 0, minChunkOrder: 0, maxChunkOrder: 15 })

  const bpStage1 = mergeNovelBlueprintBatch(null, b1, {
    id: 'bp-rich-1',
    title: '夜雨秘卷',
    sourceKind: 'script',
    sourcePath: 'materials/夜雨秘卷.txt',
    sourceHash: 'h1',
    totalChunks: 40,
    nextIndexedChunks: 16,
    now: 1000
  })

  const b2 = parseNovelBlueprintSubmission({
    dna: {
      toneAndPacing: '前期冷峻克制、中后期多方势均力敌的高压谍战拉扯，节奏逐层收紧。',
      proseCraft: '中后期加入多线交叉剪辑与静默留白，以环境倒计时放大抉择重量。',
      dialoguePatterns: ['表面让步给筹码，尾句埋入致命附加条件'],
      pacingSignature: '每两轮抛一处异常细节，高潮前先给局部甜头再亮代价，收尾必留反噬钩子。',
      conflictEngines: ['多方利益倒戈'],
      frictionPatterns: ['破局必以信任裂痕为代价'],
      twistTechniques: ['借刀杀人反控局势'],
      arcStructure: '试探入局 → 暗线反咬 → 联手反杀与代价清算'
    },
    units: [{
      chapterLabel: '中段反转',
      scenePatterns: ['反制'],
      dramaticCore: '[隐忍破局者] 利用第三方势力打破围堵。',
      conflictEngine: '多方牵制',
      frictionDesign: '第三方要求先交出关键信物',
      beatProgression: ['散布假情报', '三方窄巷对峙', '弃车保帅反咬'],
      sceneCraft: '借茶馆闲谈声掩护交接，视线余光锁定门外倒影',
      twistOrPayoff: '迫使对手转而求援',
      chunkStart: 16,
      chunkEnd: 31
    }],
    sourceEntities: ['清风渡']
  }, { startIndex: 1, minChunkOrder: 16, maxChunkOrder: 31 })

  const bpStage2 = mergeNovelBlueprintBatch(bpStage1, b2, {
    nextIndexedChunks: 32,
    now: 2000
  })
  assert.match(bpStage2.dna.toneAndPacing, /中后期多方势均力敌/, '续拆提供完整演进版摘要时应更新全局 DNA')
  assert.match(bpStage2.dna.proseCraft, /多线交叉剪辑/)
  assert.equal(bpStage2.dna.dialoguePatterns.length, 2)
  assert.deepEqual(bpStage2.units[0].beatProgression, ['笑脸抛饵试探', '对手留半句错漏反钓鱼', '借外部倒计时逼出条件'])

  // 未点亮任何路线，但开启了小说参考：正文与候选项应直接获得脱敏技法指导，且严防书名/原著专有名词/单元号泄露
  const compassOnlyNovel = applyPlotCompassNovelRef({ version: 1 }, {
    blueprintId: bpStage2.id,
    enabled: true,
    mode: 'track_arc',
    weight: 'strong',
    cursorUnit: 0
  }, { totalUnits: bpStage2.units.length })

  const directBody = plotCompassBodyText(compassOnlyNovel, { blueprint: bpStage2 })
  assert.match(directBody, /叙事技法与张力参考/)
  assert.match(directBody, /笔法质感/)
  assert.match(directBody, /对话与潜台词拉扯/)
  assert.match(directBody, /当前场面演出抓手/)
  assert.match(directBody, /戏剧推进节拍参考/)
  assert.doesNotMatch(directBody, /夜雨秘卷|顾沉|天机阁|单元 #|Unit #/, '正文技法指导必须完全剔除书名、原著专有名词与单元号')

  // 盲盒模式隐藏反转手法与分步节拍剧透
  const blindGuidance = buildNovelBodyGuidance(bpStage2, compassOnlyNovel.novelRef, { blindBox: true })
  assert.doesNotMatch(blindGuidance, /情绪反转落点|戏剧推进节拍参考/)

  const directCand = plotCompassCandidateText(compassOnlyNovel, { blueprint: bpStage2 })
  assert.match(directCand, /Narrative Craft Inspiration/)
  assert.doesNotMatch(directCand, /夜雨秘卷|顾沉|天机阁/)
  assert.ok(buildNovelCandidateGuidance(bpStage2, compassOnlyNovel.novelRef).includes('dialogue subtext'))

  // 2. 全链路 RPC：剧本库 maxBatches='all' 连拆全书 + startChunk 跳开篇 + 粘贴长文自动全拆 + turnSection/candidateSection 直通
  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginDataMap = new Map()
  const sourcePath = 'materials/长卷谍影.txt'
  const bookChunks = Array.from({ length: 40 }, (_, order) => ({
    id: `chunk-${String(order + 1).padStart(5, '0')}`,
    order,
    text: `第${order + 1}段谍战文本：主角谢临在长街茶肆用反问试探黑衣人，雨声渐密。`
  }))
  const scriptLibrary = createScriptLibrary({
    fileResources: { list: async () => [sourcePath] },
    readScript: async p => p === sourcePath
      ? { path: sourcePath, title: '长卷谍影.txt', sourceChars: 20000, chunkSize: 500, chunks: bookChunks }
      : undefined
  })

  let batchRuns = []
  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    scriptLibrary,
    workflow: { register() { return () => {} } },
    resolveGame: async gid => gid === 'g1' ? { chatId: 'c1', sessionId: 'g1', cardPath: 'cards/a.json' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: 1, key: '1:0', text: '雨夜茶摊灯火昏黄。' }),
    readPendingTurn: async () => ({ chatId: 'c1', sessionId: 'g1', turn: 1, key: '1:0', text: '雨夜茶摊灯火昏黄。' }),
    currentKey: async () => '1:0',
    readTurn: async () => ({ chatId: 'c1', sessionId: 'g1', key: '1:0', turn: 1, rawText: '雨夜茶摊灯火昏黄。', text: '雨夜茶摊灯火昏黄。' }),
    readHistory: async () => [{ turn: 1, input: '落座点茶', rawText: '雨夜茶摊灯火昏黄。', text: '雨夜茶摊灯火昏黄。' }],
    readCard: async () => ({ name: '苏晚', description: '江湖客' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    foregroundModel: async () => ({ provider: 'fg', model: 'fg-m' }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      updateSettings: async () => {}
    },
    pluginData: {
      read: async owner => pluginDataMap.get(owner) ?? null,
      save: async (owner, data) => { pluginDataMap.set(owner, structuredClone(data)) }
    },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {},
    runTask: async input => {
      const m = input.prompt.match(/Window Range: chunks #(\d+) \.\. #(\d+)/)
      const start = m ? Number(m[1]) : 0
      const end = m ? Number(m[2]) : start
      batchRuns.push({ start, end })
      await input.call('novel_blueprint_submit', {
        dna: {
          toneAndPacing: `阶段 ${start}-${end} 形成更紧凑的悬疑推拉节奏与冷峻压迫氛围`,
          proseCraft: '借微动作与环境声响渲染心理压迫，短句收束制造停顿感',
          dialoguePatterns: [`阶段${start}潜台词反问试探`],
          pacingSignature: '两轮蓄势一轮反噬，段尾留异常线索',
          conflictEngines: [`信息差博弈-${start}`],
          frictionPatterns: ['对手留错漏反钓鱼'],
          twistTechniques: ['反客为主亮底牌'],
          arcStructure: '试探 → 升级 → 反转与代价'
        },
        units: [{
          chapterLabel: `桥段_${start}_${end}`,
          scenePatterns: ['试探'],
          dramaticCore: '[隐忍破局者] 借信息差试探对手底牌。',
          conflictEngine: '暗中猜疑',
          frictionDesign: '对方同样设局试探且留有后手',
          beatProgression: ['抛饵试探', '反问交锋', '亮牌定局'],
          sceneCraft: '茶杯停在半空观察对方指尖微动',
          twistOrPayoff: '反手拿捏把柄',
          chunkStart: start,
          chunkEnd: end
        }],
        sourceEntities: ['谢临', '长卷谍影']
      })
      return { text: '' }
    }
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)
  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'g1', enabled: true })

  // 2a. 剧本库 maxBatches='all' 一次连拆完 40 块（3 批：0..15, 16..31, 32..39）
  const fullRes = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'script',
    sourcePath,
    maxBatches: 'all',
    bindToGame: true,
    wait: true
  })
  assert.equal(fullRes.status, 'done')
  assert.equal(fullRes.blueprint.indexedChunks, 40)
  assert.equal(fullRes.blueprint.totalChunks, 40)
  assert.equal(fullRes.blueprint.units.length, 3)
  assert.deepEqual(batchRuns, [{ start: 0, end: 15 }, { start: 16, end: 31 }, { start: 32, end: 39 }])
  assert.match(fullRes.blueprint.dna.toneAndPacing, /32-39/, '连拆全书后全局 DNA 应演进到后续批次视角')

  // 2b. 未点亮任何路线时，真实 turnSection 和 candidateSection 已直接注入脱敏技法（零书名/零原著人名）
  const turnCtx = await pluginApi.turnContext({ gameId: 'g1', turn: 1, target: 'story' })
  assert.equal(turnCtx.length, 1)
  assert.match(turnCtx[0].text, /叙事技法与张力参考/)
  assert.match(turnCtx[0].text, /借微动作与环境声响渲染心理压迫/)
  assert.doesNotMatch(turnCtx[0].text, /长卷谍影|谢临/)

  const candSections = await pluginApi.candidate.sections({ gameId: 'g1', turn: 1 })
  assert.equal(candSections.length, 1)
  assert.match(candSections[0].text, /Narrative Craft Inspiration/)
  assert.doesNotMatch(candSections[0].text, /长卷谍影|谢临/)

  // 2c. 剧本库指定 startChunk=20 跳过开篇独立起拆
  batchRuns = []
  const skipRes = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'script',
    sourcePath,
    startChunk: 20,
    maxBatches: 1,
    wait: true
  })
  assert.equal(skipRes.status, 'done')
  assert.deepEqual(batchRuns, [{ start: 20, end: 35 }])
  assert.equal(skipRes.blueprint.indexedChunks, 36)
  assert.match(skipRes.blueprint.title, /第21块起/)

  // 2d. 粘贴 12,000+ 汉字（超过 16 块），不传 maxBatches 默认一次性连续拆完全部粘贴文本
  batchRuns = []
  const longPaste = Array.from({ length: 650 }, (_, i) => `第${i + 1}句雨夜茶摊风声急，暗处有人反问试探筹码下落。`).join('')
  const pasteFullRes = await pluginApi.callHandler('plot-compass:analyze-novel', {
    gameId: 'g1',
    sourceKind: 'paste',
    title: '长段粘贴测试',
    text: longPaste,
    wait: true
  })
  assert.equal(pasteFullRes.status, 'done')
  assert.ok(pasteFullRes.blueprint.totalChunks > 16, '长段粘贴应切分超过 16 块')
  assert.equal(pasteFullRes.blueprint.indexedChunks, pasteFullRes.blueprint.totalChunks, '粘贴拆书默认应一次性连拆完全部块')
  assert.ok(batchRuns.length >= 2)

  mounted.dispose()
})

test('剧情罗盘面板小说参考增强 UI：拆书规模选择、起始块、连拆余下与技法详情展示', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 2,
    scriptLibraryAvailable: true,
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '' },
    novelBlueprints: [
      {
        id: 'bp-rich-ui',
        title: '长卷权谋',
        sourceKind: 'script',
        sourcePath: 'materials/长卷权谋.txt',
        sourceHash: 'hash-1',
        sourceChars: 30000,
        totalChunks: 60,
        indexedChunks: 16,
        dna: {
          toneAndPacing: '冷峻高压拉扯',
          proseCraft: '环境冷细节衬托心理博弈',
          dialoguePatterns: ['反问试探不交底'],
          pacingSignature: '两轮蓄势一轮反转',
          conflictEngines: ['信息差反制'],
          frictionPatterns: ['盟友各怀私心'],
          twistTechniques: ['反客为主'],
          arcStructure: '试探 → 反转'
        },
        units: [
          {
            index: 0,
            id: 'unit-1',
            chapterLabel: '密室试探',
            scenePatterns: ['试探'],
            dramaticCore: '以假情报摸底',
            conflictEngine: '信息差',
            frictionDesign: '对方留半句错漏反钓鱼',
            beatProgression: ['抛饵试探', '反咬逼供'],
            sceneCraft: '茶杯悬停半空观察眼神',
            twistOrPayoff: '拿捏把柄',
            chunkStart: 0,
            chunkEnd: 15
          }
        ]
      }
    ],
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    plotCompass: {
      strength: 'guided',
      pace: 'natural',
      stalledTurns: 0,
      blindBox: false,
      customDirective: '',
      goal: { enabled: false, horizon: 'shortTerm', text: '' },
      novelRef: { enabled: true, blueprintId: 'bp-rich-ui', mode: 'adapt_structure', weight: 'balanced', cursorUnit: 0, adaptedUnits: [], skippedUnits: [], graftNote: '' },
      autoUpdateInterval: 0,
      maxRoutes: 4,
      playArchetypes: [],
      customArchetypes: [],
      situationDigest: '',
      shortTerm: [],
      midTerm: [],
      longTerm: [],
      pinned: { shortTerm: null, midTerm: null, longTerm: null },
      archived: [],
      chatHistory: [],
      basedOnTurn: 2
    }
  }

  const calls = []
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    async callHost(name, args) {
      calls.push([name, args])
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:list-script-sources') {
        return { available: true, sources: [{ path: 'materials/长卷权谋.txt', title: '长卷权谋.txt', chunkCount: 60 }] }
      }
      if (name === 'plot-compass:analyze-novel') return { status: 'running', blueprintId: 'bp-new' }
      if (name === 'plot-compass:continue-novel') return { status: 'running', blueprintId: 'bp-rich-ui' }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-rich' })) })

  const novelTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('小说'))
  await act(async () => { novelTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.textContent, /已实时向正文与候选项注入脱敏笔法/)

  // 展开查看骨架详情：展示笔法质感、对话博弈、悬念节律、节拍与演出抓手
  const viewBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '查看骨架')
  await act(async () => { viewBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(host.textContent, /笔法质感：环境冷细节衬托心理博弈/)
  assert.match(host.textContent, /对话博弈：反问试探不交底/)
  assert.match(host.textContent, /悬念节律：两轮蓄势一轮反转/)
  assert.match(host.textContent, /节拍：抛饵试探 → 反咬逼供/)
  assert.match(host.textContent, /演出抓手：茶杯悬停半空观察眼神/)

  // 剩余 44 块（>16），应出现「连拆余下」按钮并发送 maxBatches: 'all'
  const contAllBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '连拆余下')
  assert.ok(contAllBtn)
  await act(async () => { contAllBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(calls.some(([name, args]) => name === 'plot-compass:continue-novel' && args.blueprintId === 'bp-rich-ui' && args.maxBatches === 'all'))

  // 从剧本库拆书表单：选择「连拆全书」并设置起始块为 10（传 0-based startChunk=9）
  const fromScriptBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '+ 从剧本库拆书')
  await act(async () => { fromScriptBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const allBatchChip = [...host.querySelectorAll('button')].find(b => b.textContent === '连拆全书')
  assert.ok(allBatchChip)
  await act(async () => { allBatchChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

  const startInput = host.querySelector('input[aria-label="拆书起始块序号"]')
  assert.ok(startInput)
  const nativeSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  await act(async () => {
    nativeSetter.call(startInput, '10')
    startInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  const startBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '开始提炼叙事骨架')
  await act(async () => { startBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(calls.some(([name, args]) =>
    name === 'plot-compass:analyze-novel' && args.sourceKind === 'script' && args.maxBatches === 'all' && args.startChunk === 9
  ))

  await act(async () => { root.unmount() })
})

test('剧情罗盘生成失败不静默：非主动 AbortError、自动更新缺模型、实时建议失败原因与 dismissError', async () => {
  const { createPlotCompassService, normalizeGameRecord } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass-service.js')

  const records = new Map()
  const statusHistory = []
  let tick = 1000
  let modelAvailable = true
  let agentMode = 'upstream-abort'

  const store = {
    async readGame(gameId) {
      return structuredClone(records.get(gameId) || normalizeGameRecord({ enabled: true }))
    },
    async updateGame(gameId, mutator) {
      const current = await store.readGame(gameId)
      const next = await mutator(current)
      if (next !== undefined) {
        const normalized = normalizeGameRecord(next)
        records.set(gameId, normalized)
        return structuredClone(normalized)
      }
      return current
    }
  }

  let releaseCancelable = null
  const service = createPlotCompassService({
    store,
    contextReader: {
      latestTurn: async () => 6,
      recentMessages: async () => [],
      load: async () => ({
        card: { name: '林疏' },
        playerName: '你',
        messages: [{ role: 'assistant', turn: 6, text: '茶馆门外雨声渐急。' }],
        basedOnTurn: 6
      })
    },
    promptText: () => 'planner prompt',
    resolveModel: async () => (modelAvailable ? { provider: 'mock', model: 'bg-1' } : null),
    runAgent: async ({ signal }) => {
      if (agentMode === 'upstream-abort') {
        const err = new Error('This operation was aborted')
        err.name = 'AbortError'
        throw err
      }
      if (agentMode === 'hang-until-cancel') {
        return await new Promise((_, reject) => {
          releaseCancelable = () => {
            const err = new Error('aborted by player')
            err.name = 'AbortError'
            reject(err)
          }
          signal?.addEventListener('abort', releaseCancelable, { once: true })
        })
      }
      return { text: '' }
    },
    callModel: async () => '',
    onStatus: gameId => {
      statusHistory.push(structuredClone(records.get(gameId)?.task))
    },
    onError: () => {},
    now: () => ++tick
  })

  await service.setEnabled({ gameId: 'g-err', enabled: true })

  // 1. 上游/超时抛出 AbortError（非玩家主动取消）：必须记为 failed 并给明确报错，不得静默归回 idle
  const abortRes = await service.generate({ gameId: 'g-err', scope: 'shortTerm', wait: true })
  assert.equal(abortRes.status, 'failed')
  assert.equal(abortRes.plotCompassTask.status, 'failed')
  assert.match(abortRes.plotCompassTask.error, /中断或超时/)

  // 2. 脑暴对话收到非主动 AbortError 同样记为 failed
  const chatAbortRes = await service.chat({ gameId: 'g-err', message: '帮我想一个反转', wait: true })
  assert.equal(chatAbortRes.status, 'failed')
  assert.equal(chatAbortRes.plotCompassTask.scope, 'chat')
  assert.match(chatAbortRes.plotCompassTask.error, /中断或超时/)

  // 3. dismissError 安全清除失败状态
  const dismissed = await service.dismissError({ gameId: 'g-err', kind: 'task' })
  assert.equal(dismissed.plotCompassTask.status, 'idle')
  assert.equal(dismissed.plotCompassTask.error, '')

  // 4. 玩家主动取消仍正确复位为 idle，不报失败
  agentMode = 'hang-until-cancel'
  const runningPromise = service.generate({ gameId: 'g-err', scope: 'all', wait: false })
  await runningPromise
  await service.cancel({ gameId: 'g-err' })
  await service.wait('g-err')
  const afterCancel = await store.readGame('g-err')
  assert.equal(afterCancel.task.status, 'idle')
  assert.equal(afterCancel.task.error, '')

  // 5. 定时自动更新到达间隔但缺少可用模型时，必须写入 failed 并推送，而不是静默 return null
  await service.setPreferences({ gameId: 'g-err', autoUpdateInterval: 3 })
  modelAvailable = false
  await service.autoUpdateOnTurn({ gameId: 'g-err', turn: 6, wait: true })
  const afterAutoFail = await store.readGame('g-err')
  assert.equal(afterAutoFail.task.status, 'failed')
  assert.match(afterAutoFail.task.error, /定时自动更新失败.*模型/)
  assert.ok(statusHistory.some(item => item?.status === 'failed' && /定时自动更新失败/.test(item?.error || '')))

  // 6. 脑暴实时建议预测：缺模型与空结果均返回明确 error 字段
  const unavailSug = await service.predictBrainstormSuggestions({ gameId: 'g-err', force: true })
  assert.equal(unavailSug.status, 'unavailable')
  assert.match(unavailSug.error || '', /模型/)

  modelAvailable = true
  const emptySug = await service.predictBrainstormSuggestions({ gameId: 'g-err', force: true })
  assert.equal(emptySug.status, 'empty')
  assert.match(emptySug.error || '', /未返回有效/)
})

test('剧情罗盘前端失败明确告知 UI：顶栏跨页签固定告警、脑暴手动刷新报错、输入栏浮层与状态页提示', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    document: dom.window.document,
    setTimeout,
    clearTimeout,
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const watchers = new Set()
  const rpcCalls = []
  const openedPanels = []
  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 5,
    plotCompassTask: { status: 'running', scope: 'shortTerm', error: '', updatedAt: 100 },
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '', updatedAt: 0 },
    plotCompass: {
      ...emptyPlotCompass(),
      basedOnTurn: 4
    }
  }
  const emitState = () => {
    for (const cb of [...watchers]) cb(structuredClone(statePayload))
  }

  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    openPanel(panelId, gid) {
      openedPanels.push([panelId, gid])
      return true
    },
    watchState(_gid, name, cb) {
      if (name === 'compass') watchers.add(cb)
      return () => watchers.delete(cb)
    },
    async callHost(name, args) {
      rpcCalls.push([name, args])
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:generate') {
        statePayload.plotCompassTask = { status: 'running', scope: args.scope || 'all', error: '', updatedAt: 300 }
        return { ok: true, status: 'running', scope: args.scope || 'all' }
      }
      if (name === 'plot-compass:dismiss-error') {
        statePayload.plotCompassTask = { status: 'idle', scope: 'all', error: '', updatedAt: 400 }
        return { ok: true, plotCompassTask: structuredClone(statePayload.plotCompassTask), novelBlueprintTask: structuredClone(statePayload.novelBlueprintTask) }
      }
      if (name === 'plot-compass:suggest-brainstorm') {
        return { ok: true, status: 'failed', error: '模型配额不足（429）', suggestions: null }
      }
      return { ok: true }
    }
  }

  // 1. 面板未打开时，仅挂载输入栏按钮 PlotCompassComposerTool
  const toolHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(toolHost)
  const toolRoot = createRoot(toolHost)
  await act(async () => { toolRoot.render(React.createElement(mod.PlotCompassComposerTool, { ui, sessionId: 'g-ui-err', busy: false })) })

  // 后台推演从 running -> failed
  statePayload.plotCompassTask = { status: 'failed', scope: 'shortTerm', error: '上游模型 503 服务不可用', updatedAt: 200 }
  await act(async () => { emitState() })

  const toolBtn = toolHost.querySelector('button.dsh-tavern-compass-tool-btn')
  assert.ok(toolBtn.classList.contains('is-error'), '输入栏罗盘按钮应进入失败红态')
  assert.ok(toolHost.querySelector('.dsh-tavern-compass-tool-dot.is-error'), '输入栏罗盘按钮应展示错误红点')
  assert.match(toolBtn.getAttribute('aria-label') || '', /上游模型 503 服务不可用/)

  const floatingAlert = dom.window.document.querySelector('.pc-floating-alert[role="alert"]')
  assert.ok(floatingAlert, '面板未打开时应在主界面弹出全局失败浮层')
  assert.match(floatingAlert.textContent, /今期路线生成失败/)
  assert.match(floatingAlert.textContent, /上游模型 503 服务不可用/)

  // 点击浮层「重试」直接发起 plot-compass:generate，并收起浮层
  const floatingRetry = [...floatingAlert.querySelectorAll('button')].find(b => b.textContent === '重试')
  assert.ok(floatingRetry)
  await act(async () => { floatingRetry.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(rpcCalls.some(([name, args]) => name === 'plot-compass:generate' && args.scope === 'shortTerm'))
  assert.equal(dom.window.document.querySelector('.pc-floating-alert'), null)

  // 2. 再次失败，同时挂载可见的 PlotCompassPanel：外部浮层不重复弹出，面板顶栏固定区跨页签始终可见
  const panelHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(panelHost)
  const panelRoot = createRoot(panelHost)
  await act(async () => { panelRoot.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-ui-err', visible: true })) })

  statePayload.plotCompassTask = { status: 'failed', scope: 'all', error: 'API Key 无效（401）', updatedAt: 500 }
  await act(async () => { emitState() })
  assert.equal(dom.window.document.querySelector('.pc-floating-alert'), null, '面板已打开可见时不应重复弹出外部浮层')

  // 切到「设置」页签：顶栏固定区的红色告警条依然可见
  const settingsTab = [...panelHost.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('设置'))
  await act(async () => { settingsTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const topAlert = panelHost.querySelector('.pc-wb-top .pc-alert.is-error[role="alert"]')
  assert.ok(topAlert, '切到设置页时顶栏固定区仍应显示失败告警')
  assert.match(topAlert.textContent, /API Key 无效（401）/)
  assert.ok(panelHost.querySelector('.pc-toast.is-alert'), '新失败时面板底部应弹出红色警示 toast')

  // 点击关闭 × 调用 dismiss-error
  const closeErrBtn = topAlert.querySelector('button.pc-alert-close')
  assert.ok(closeErrBtn)
  await act(async () => { closeErrBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.ok(rpcCalls.some(([name, args]) => name === 'plot-compass:dismiss-error' && args.kind === 'task'))
  assert.equal(panelHost.querySelector('.pc-wb-top .pc-alert.is-error'), null)

  // 3. 脑暴页主动点「↻」刷新实时建议失败时明确报错，不再静默
  const brainstormTab = [...panelHost.querySelectorAll('button[role="tab"]')].find(b => b.textContent.startsWith('脑爆'))
  await act(async () => { brainstormTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const refreshSugBtn = panelHost.querySelector('button.pc-quick-refresh')
  assert.ok(refreshSugBtn)
  await act(async () => { refreshSugBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  const sugErrAlert = panelHost.querySelector('.pc-wb-top .pc-alert.is-error[role="alert"]')
  assert.ok(sugErrAlert, '手动刷新实时建议失败时必须明确告知')
  assert.match(sugErrAlert.textContent, /模型配额不足（429）/)

  // 4. 酒馆状态页 PlotCompassStatusSection 明确展示失败原因和重试按钮
  statePayload.plotCompassTask = { status: 'failed', scope: 'all', error: '后台模型连接超时', updatedAt: 600 }
  const statusHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(statusHost)
  const statusRoot = createRoot(statusHost)
  await act(async () => { statusRoot.render(React.createElement(mod.PlotCompassStatusSection, { ui, gameId: 'g-ui-err' })) })
  const statusErr = statusHost.querySelector('.dsh-tavern-compass-status-error[role="alert"]')
  assert.ok(statusErr)
  assert.match(statusErr.textContent, /后台模型连接超时/)
  assert.ok([...statusErr.querySelectorAll('button')].some(b => b.textContent === '重试推演'))

  await act(async () => {
    statusRoot.unmount()
    panelRoot.unmount()
    toolRoot.unmount()
  })
})

test('剧情罗盘提示词、工具 Schema 与正文/脑暴注入全面反说教、去强制苦情代价并保持鲜活戏感', async () => {
  const promptMd = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/prompts/plot-compass.md', import.meta.url), 'utf8')
  assert.match(promptMd, /Anti-Preachiness/)
  assert.match(promptMd, /Mirror the Story's Real Vibe/)
  assert.match(promptMd, /Playable Hook/)
  assert.doesNotMatch(promptMd, /risk a setback or a price/, '不应强制每条路线必须吃瘪或付出代价')

  const {
    PLOT_COMPASS_BRAINSTORM_SYSTEM,
    PLOT_COMPASS_SUGGESTIONS_SYSTEM,
    buildPlotCompassMaterial,
    buildPlotCompassSubmitTool,
    plotCompassBodyText,
    plotCompassCandidateText,
    readPlotCompass
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  const tool = buildPlotCompassSubmitTool(4)
  assert.match(tool.description, /严禁说教/)
  assert.match(tool.parameters.properties.shortTerm.items.properties.beats.items.properties.friction.description, /严禁为显得深刻硬塞苦情代价/)
  assert.match(tool.parameters.properties.longTerm.description, /切忌强行拔高成拯救世界或悲情说教史诗/)

  const material = buildPlotCompassMaterial({
    card: { name: '林夕', description: '嘴硬心软的毒舌室友' },
    messages: [{ role: 'assistant', turn: 1, text: '她把手机扣在桌上，耳尖微红地瞪了你一眼。' }],
    compass: readPlotCompass({ version: 1 }),
    scope: 'all'
  })
  assert.match(material, /FINAL TONE & FUN CHECK/)
  assert.match(material, /Strictly reject preachiness/)

  const pinned = readPlotCompass({
    version: 1,
    strength: 'guided',
    shortTerm: [{
      id: 'st-fun',
      tag: '反撩试探',
      title: '顺着她的嘴硬把局势反客为主',
      summary: '借她刚露出的破绽逗她破功',
      beats: [{ text: '把她的嘴硬话术逼成破功反撩', turns: 2, friction: '她死鸭子嘴硬企图转移话题', doneWhen: '她挂不住假正经当场破功' }]
    }],
    pinned: { shortTerm: 'st-fun', midTerm: null, longTerm: null }
  })
  const body = plotCompassBodyText(pinned)
  assert.match(body, /戏感优先与反说教/)
  assert.doesNotMatch(body, /讨价还价或反制，行动可能受阻并付出代价/)

  const cand = plotCompassCandidateText(pinned)
  assert.match(cand, /NEVER generate preachy/)
  assert.match(PLOT_COMPASS_BRAINSTORM_SYSTEM, /Anti-Preachiness/)
  assert.match(PLOT_COMPASS_SUGGESTIONS_SYSTEM, /ZERO preachiness/)
})

test('剧情罗盘调试日志与自定义无输出超时：失败保留 traceSessionId、流式思考/正文/半截工具参数、dismissError 不丢失且可配置超时', async () => {
  const { apply } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/index.js')
  const { createPlotCompassService } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass-service.js')
  let gameData = { enabled: true }
  let pluginData = null
  const handlers = new Map()
  const runTaskCalls = []

  apply({
    tavern: {
      readGameData: async () => ({ data: structuredClone(gameData) }),
      saveGameData: async ({ data }) => { gameData = structuredClone(data) },
      readPluginData: async () => ({ data: structuredClone(pluginData) }),
      savePluginData: async ({ data }) => { pluginData = structuredClone(data) },
      getTurnState: async () => ({ turn: 3, text: '苏晚在廊下停步。', variables: {} }),
      getPlayMaterial: async () => ({
        card: { name: '苏晚', description: '冷面剑修' },
        playerName: '沈砚',
        turns: [{ turn: 3, input: '我追上去问她', text: '苏晚在廊下停步。' }]
      }),
      backgroundModel: async () => ({ provider: 'deepseek', model: 'deepseek-reasoner' }),
      runTask: async input => {
        runTaskCalls.push(input)
        input.onProgress?.({ type: 'session', traceSessionId: 'trace-timeout-1', selection: input.selection })
        input.onProgress?.({ type: 'frame', frame: { type: 'start', attemptId: 'att-1' } })
        input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'att-1', chunk: { type: 'reasoning-delta', text: '先梳理苏晚此刻的试探意图…' } } })
        input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'att-1', chunk: { type: 'text-delta', text: '准备提交路线。' } } })
        input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'att-1', chunk: { type: 'text-delta', text: '   ' } } })
        input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'att-1', chunk: { type: 'tool-call-delta', index: 0, name: 'plot_compass_submit', argumentsDelta: '{"shortTerm":[{"tag":"试探"' } } })
        const err = Object.assign(new Error('后台模型连续 480 秒没有有效输出，已停止等待。'), {
          code: 'BACKGROUND_MODEL_IDLE_TIMEOUT',
          traceSessionId: 'trace-timeout-1'
        })
        throw err
      },
      handle: (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name) },
      publishState: async () => {}
    }
  })

  // 1) 默认超时为 300 秒，调整为 480 秒后全局生效并透传 idleTimeoutMs
  const initialState = await handlers.get('plot-compass:state')({ gameId: 'g-dbg' })
  assert.equal(initialState.idleTimeoutSec, 300)

  const setTimeoutRes = await handlers.get('plot-compass:set-timeout')({ gameId: 'g-dbg', idleTimeoutSec: 480 })
  assert.equal(setTimeoutRes.idleTimeoutSec, 480)
  assert.equal(pluginData.idleTimeoutSec, 480)

  // 2) 执行推演触发超时失败，验证 traceSessionId、思考、正文、半截工具参数和统计均被记录
  const genRes = await handlers.get('plot-compass:generate')({ gameId: 'g-dbg', scope: 'all', wait: true })
  assert.equal(genRes.plotCompassTask.status, 'failed')
  assert.equal(genRes.plotCompassTask.traceSessionId, 'trace-timeout-1')
  assert.equal(runTaskCalls.length, 1)
  assert.equal(runTaskCalls[0].idleTimeoutMs, 480000)

  const logsRes = await handlers.get('plot-compass:debug-logs')({ gameId: 'g-dbg' })
  assert.equal(logsRes.debugLogs.length, 1)
  const entry = logsRes.debugLogs[0]
  assert.equal(entry.status, 'failed')
  assert.equal(entry.errorCode, 'BACKGROUND_MODEL_IDLE_TIMEOUT')
  assert.equal(entry.traceSessionId, 'trace-timeout-1')
  assert.equal(entry.idleTimeoutMs, 480000)
  assert.match(entry.reasoning, /先梳理苏晚此刻的试探意图/)
  assert.match(entry.text, /准备提交路线/)
  assert.equal(entry.stats.emptyChunks, 1)
  assert.equal(entry.partialToolCalls.length, 1)
  assert.equal(entry.partialToolCalls[0].name, 'plot_compass_submit')
  assert.match(entry.partialToolCalls[0].argumentsText, /"tag":"试探"/)

  // 3) dismissError 清除失败红条但保留调试日志，clear-debug-logs 才清空
  await handlers.get('plot-compass:dismiss-error')({ gameId: 'g-dbg', kind: 'task' })
  const afterDismiss = await handlers.get('plot-compass:state')({ gameId: 'g-dbg' })
  assert.equal(afterDismiss.plotCompassTask.status, 'idle')
  assert.equal(afterDismiss.debugLogs.length, 1)

  await handlers.get('plot-compass:clear-debug-logs')({ gameId: 'g-dbg' })
  const afterClear = await handlers.get('plot-compass:debug-logs')({ gameId: 'g-dbg' })
  assert.equal(afterClear.debugLogs.length, 0)

  // 4) 验证 service.setIdleTimeout 对越界值钳制
  const memSvc = createPlotCompassService({
    store: { readGame: async () => ({ enabled: true }), updateGame: async (_id, fn) => fn({ enabled: true }) },
    contextReader: { load: async () => ({ card: { name: 'A' }, messages: [], basedOnTurn: 1 }), latestTurn: async () => 1 },
    promptText: 'sys',
    resolveModel: async () => ({ provider: 'p', model: 'm' }),
    runAgent: async () => ({ text: '' })
  })
  assert.equal((await memSvc.setIdleTimeout({ gameId: 'g1', idleTimeoutSec: 9999 })).idleTimeoutSec, 600)
  assert.equal((await memSvc.setIdleTimeout({ gameId: 'g1', idleTimeoutSec: 10 })).idleTimeoutSec, 60)
})

test('剧情罗盘调试日志与超时配置 UI：失败告警展开查看实际输出与子代理轨迹，设置页切换超时上限', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')
  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    document: dom.window.document,
    setTimeout,
    clearTimeout,
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const rpcCalls = []
  const openedTraces = []
  const sampleLog = {
    id: 'pcrun-1',
    scope: 'all',
    status: 'failed',
    startedAt: 1000,
    endedAt: 91000,
    durationMs: 90000,
    firstFrameMs: 500,
    firstOutputMs: 1200,
    idleTimeoutMs: 300000,
    model: { provider: 'deepseek', model: 'deepseek-reasoner' },
    traceSessionId: 'trace-ui-9',
    error: '后台模型连续 300 秒没有有效输出，已停止等待。',
    errorCode: 'BACKGROUND_MODEL_IDLE_TIMEOUT',
    stats: { attempts: 1, frameCount: 4, validChunks: 3, emptyChunks: 1, reasoningChars: 12, textChars: 8, toolCallDeltas: 1, toolCallsCount: 0 },
    reasoning: '测试思考片段：先观察局势',
    text: '测试实际输出正文',
    toolCalls: [],
    partialToolCalls: [{ name: 'plot_compass_submit', argumentsText: '{"shortTerm":[', totalChars: 14 }],
    finishReasons: [],
    events: [{ offsetMs: 0, kind: 'attempt-start', detail: '第 1 轮请求开始' }]
  }
  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    idleTimeoutSec: 300,
    latestAssistantTurn: 3,
    plotCompassTask: { status: 'failed', scope: 'all', error: sampleLog.error, updatedAt: 91000, traceSessionId: 'trace-ui-9' },
    debugLogs: [sampleLog],
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '', updatedAt: 0 },
    plotCompass: emptyPlotCompass()
  }

  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    watchState: () => () => {},
    async callHost(name, args) {
      rpcCalls.push([name, args])
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:debug-logs') return { ok: true, debugLogs: [structuredClone(sampleLog)] }
      if (name === 'plot-compass:set-timeout') {
        statePayload.idleTimeoutSec = args.idleTimeoutSec
        return { ok: true, idleTimeoutSec: args.idleTimeoutSec }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(React.createElement(mod.PlotCompassPanel, {
      ui,
      gameId: 'g-ui-dbg',
      visible: true,
      openTrace: target => { openedTraces.push(target) }
    }))
  })

  // 1) 失败告警上存在「调试日志」和「查看轨迹」按钮
  const debugBtn = [...host.querySelectorAll('.pc-alert-actions button')].find(b => b.textContent === '调试日志')
  const traceBtn = [...host.querySelectorAll('.pc-alert-actions button')].find(b => b.textContent === '查看轨迹')
  assert.ok(debugBtn, '失败告警应显示「调试日志」按钮')
  assert.ok(traceBtn, '有 traceSessionId 时应显示「查看轨迹」按钮')

  await act(async () => { debugBtn.click() })
  assert.match(host.textContent, /测试思考片段：先观察局势/)
  assert.match(host.textContent, /测试实际输出正文/)
  assert.match(host.textContent, /未闭合\/流式工具调用参数/)
  assert.ok(rpcCalls.some(([name]) => name === 'plot-compass:debug-logs'))

  await act(async () => { traceBtn.click() })
  assert.deepEqual(JSON.parse(JSON.stringify(openedTraces)), [{ parentSessionId: 'g-ui-dbg', childSessionId: 'trace-ui-9', mode: 'unknown' }])

  // 2) 切到设置页，切换「无输出超时上限」为 8 分钟（480 秒）
  const settingsTab = [...host.querySelectorAll('button[role="tab"]')].find(b => b.textContent.includes('设置'))
  assert.ok(settingsTab)
  await act(async () => { settingsTab.click() })
  const timeoutBtn = [...host.querySelectorAll('[aria-label="剧情罗盘无输出超时上限"] button')].find(b => b.textContent === '8 分钟')
  assert.ok(timeoutBtn)
  await act(async () => { timeoutBtn.click() })
  assert.ok(rpcCalls.some(([name, args]) => name === 'plot-compass:set-timeout' && args.idleTimeoutSec === 480))

  await act(async () => { root.unmount() })
})

test('剧情罗盘长错误告警限高折叠：剥离 Received arguments 到可滚动详情并采用纵向布局', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')

  // 样式契约：浮动告警、面板告警、详情块均有限高和滚动，且 .pc-alert.is-error 为纵向布局
  assert.match(source, /\.pc-floating-alert\s*\{[^}]*max-height:\s*min\(60vh,[^}]*overflow:\s*hidden/s)
  assert.match(source, /\.pc-floating-alert-msg\s*\{[^}]*max-height:\s*160px;[^}]*overflow-y:\s*auto/s)
  assert.match(source, /\.pc-alert\.is-error\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*stretch/s)
  assert.match(source, /\.pc-alert-msg\s*\{[^}]*max-height:\s*120px;[^}]*overflow-y:\s*auto/s)
  assert.match(source, /\.pc-alert-detail-pre\s*\{[^}]*max-height:\s*160px;[^}]*overflow:\s*auto/s)

  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    document: dom.window.document,
    setTimeout,
    clearTimeout,
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const hugeJson = '{"chapters":[' + Array.from({ length: 40 }, (_, i) => `{"index":${i},"title":"第${i + 1}章 很长的拆书参数内容"}`).join(',') + ']}'
  const longNovelError = `Unexpected non-whitespace character after JSON at position 8026 (line 1 column 8027). Received arguments: ${hugeJson}`

  const watchers = new Set()
  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 5,
    plotCompassTask: { status: 'idle', scope: 'all', error: '', updatedAt: 100 },
    novelBlueprintTask: { status: 'running', blueprintId: 'bp-1', title: '长篇测试', progressText: '拆解中', error: '', updatedAt: 100 },
    plotCompass: emptyPlotCompass()
  }
  const emitState = () => {
    for (const cb of [...watchers]) cb(structuredClone(statePayload))
  }
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    openPanel: () => true,
    watchState(_gid, name, cb) {
      if (name === 'compass') watchers.add(cb)
      return () => watchers.delete(cb)
    },
    async callHost(name) {
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      return { ok: true }
    }
  }

  // 1) 面板未打开时，浮动告警只把摘要放进 .pc-floating-alert-msg，完整 arguments 折叠在 <details><pre>
  const toolHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(toolHost)
  const toolRoot = createRoot(toolHost)
  await act(async () => { toolRoot.render(React.createElement(mod.PlotCompassComposerTool, { ui, sessionId: 'g-long-err', busy: false })) })

  statePayload.novelBlueprintTask = { status: 'failed', blueprintId: 'bp-1', title: '长篇测试', progressText: '', error: longNovelError, updatedAt: 200 }
  await act(async () => { emitState() })

  const floatingAlert = dom.window.document.querySelector('.pc-floating-alert[role="alert"]')
  assert.ok(floatingAlert, '应弹出浮动告警')
  const floatingMsg = floatingAlert.querySelector('.pc-floating-alert-msg')
  assert.ok(floatingMsg)
  assert.match(floatingMsg.textContent, /Unexpected non-whitespace character after JSON/)
  assert.doesNotMatch(floatingMsg.textContent, /Received arguments/, '浮动告警摘要不应直接铺开整段 Received arguments JSON')
  const floatingDetails = floatingAlert.querySelector('details.pc-alert-details')
  assert.ok(floatingDetails, '长错误应提供可折叠详情容器')
  assert.equal(floatingDetails.hasAttribute('open'), false, '完整错误详情默认应处于折叠状态')
  assert.match(floatingDetails.querySelector('pre.pc-alert-detail-pre')?.textContent || '', /Received arguments:/)
  assert.ok(floatingAlert.querySelector('.pc-floating-alert-head button.pc-alert-close'), '关闭按钮应在固定头部可见')

  const toolBtn = toolHost.querySelector('button.dsh-tavern-compass-tool-btn')
  assert.doesNotMatch(toolBtn.getAttribute('aria-label') || '', /Received arguments/, '工具栏按钮提示应使用摘要而非整段 JSON')

  // 2) 面板打开时，顶栏拆书失败告警采用头部关闭按钮 + 正文折叠详情 + 独立操作区
  const panelHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(panelHost)
  const panelRoot = createRoot(panelHost)
  await act(async () => { panelRoot.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-long-err', visible: true })) })

  const panelAlert = panelHost.querySelector('.pc-wb-top .pc-alert.is-error[role="alert"]')
  assert.ok(panelAlert, '面板顶栏应显示拆书失败告警')
  assert.ok(panelAlert.querySelector('.pc-alert-head button.pc-alert-close'), '关闭按钮应位于独立头部行')
  assert.ok(panelAlert.querySelector('.pc-alert-actions'), '操作按钮应位于独立操作区')
  const panelMsg = panelAlert.querySelector('.pc-alert-msg')
  assert.ok(panelMsg)
  assert.match(panelMsg.textContent, /Unexpected non-whitespace character after JSON/)
  assert.doesNotMatch(panelMsg.textContent, /Received arguments/, '面板告警摘要不应直接铺开完整 arguments JSON')
  const panelDetails = panelAlert.querySelector('details.pc-alert-details')
  assert.ok(panelDetails)
  assert.equal(panelDetails.hasAttribute('open'), false)
  assert.match(panelDetails.querySelector('pre.pc-alert-detail-pre')?.textContent || '', /第40章/)

  await act(async () => {
    panelRoot.unmount()
    toolRoot.unmount()
  })
})

test('剧情罗盘目标导向长度放宽与非静默截断：640/1000字完整落盘、超限告警与显式截断响应', async t => {
  const {
    PLOT_COMPASS_MAX_GOAL_LENGTH,
    PLOT_COMPASS_MAX_GUIDANCE_LENGTH,
    PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH,
    applyPlotCompassGoal,
    buildPlotCompassMaterial,
    emptyPlotCompass,
    normalizePlotCompassGoalText
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')

  assert.equal(PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH, 300)
  assert.equal(PLOT_COMPASS_MAX_GOAL_LENGTH, 1000)
  assert.ok(PLOT_COMPASS_MAX_GUIDANCE_LENGTH >= PLOT_COMPASS_MAX_GOAL_LENGTH + 200)

  // 1) 640 字和恰好 1000 字的目标均可原样完整落盘，不会被 300 字硬切或掉到 999
  const goal640 = '终局目标：'.padEnd(640, '甲')
  const meta640 = normalizePlotCompassGoalText(goal640)
  assert.equal(meta640.truncated, false)
  assert.equal(meta640.originalLength, 640)
  assert.equal(meta640.savedLength, 640)
  assert.equal(meta640.text, goal640)

  const goal1000 = '甲'.repeat(999) + '末'
  const meta1000 = normalizePlotCompassGoalText(goal1000)
  assert.equal(meta1000.truncated, false)
  assert.equal(meta1000.savedLength, 1000)
  assert.equal(meta1000.text.endsWith('末'), true)

  const saved640 = applyPlotCompassGoal(emptyPlotCompass(), { horizon: 'longTerm', text: goal640 })
  assert.equal(saved640.goal.text.length, 640)
  assert.equal(saved640.goal.text, goal640)

  // 长目标拼入 guidance 和 <player_goal> 时都不被 800 字截断成半句
  const longGuidance = `玩家已设定「长期」目标导向：「${goal1000}」。请收束整棵剧情树。`
  const material = buildPlotCompassMaterial({
    card: { name: '苏晚' },
    compass: applyPlotCompassGoal(emptyPlotCompass(), { horizon: 'longTerm', text: goal1000 }),
    scope: 'all',
    guidance: longGuidance
  })
  assert.ok(material.includes(goal1000), '<player_goal> 应包含完整 1000 字目标')
  assert.ok(material.includes('请收束整棵剧情树。'), 'guidance 携带 1000 字目标尾部不应被截断')

  // 2) 超出硬上限时返回显式截断元数据，服务端打 warn 且通过 RPC 告知前端
  const goal1150 = '长'.repeat(1150)
  const meta1150 = normalizePlotCompassGoalText(goal1150)
  assert.equal(meta1150.truncated, true)
  assert.equal(meta1150.originalLength, 1150)
  assert.equal(meta1150.savedLength, 1000)
  assert.equal(meta1150.maxLength, 1000)

  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => { warnings.push(args.map(String).join(' ')) }
  t.after(() => { console.warn = origWarn })

  const storyEvents = createStoryEvents()
  const gameDataMap = new Map()
  const pluginApi = createTavernPluginApi({
    ctx: {},
    loaderOrigin: () => 'host',
    storyEvents,
    workflow: { register() { return () => {} } },
    resolveGame: async gameId => gameId === 'gGoalLen' ? { chatId: 'cGoalLen', sessionId: 'gGoalLen' } : null,
    readLatestSettledTurn: async () => ({ chatId: 'cGoalLen', sessionId: 'gGoalLen', turn: 2, key: '2:0', text: '风雪夜归人。' }),
    readPendingTurn: async () => ({ chatId: 'cGoalLen', sessionId: 'gGoalLen', turn: 2, key: '2:0', text: '风雪夜归人。' }),
    currentKey: async () => '2:0',
    readTurn: async () => ({ chatId: 'cGoalLen', sessionId: 'gGoalLen', key: '2:0', turn: 2, rawText: '风雪夜归人。', text: '风雪夜归人。' }),
    readHistory: async () => [{ turn: 2, input: '我推开门', rawText: '风雪夜归人。', text: '风雪夜归人。' }],
    readCard: async () => ({ name: '苏晚' }),
    readPlayerName: async () => '你',
    backgroundModel: async () => ({ provider: 'bg', model: 'bg-m' }),
    readPlayMaterial: async () => ({ posture: '', guides: [], ledger: null, worldbookEntries: [] }),
    data: {
      readGame: async ({ chatId, owner }) => gameDataMap.get(`${chatId}:${owner}`) || null,
      saveGame: async ({ chatId, owner, data }) => { gameDataMap.set(`${chatId}:${owner}`, structuredClone(data)) },
      readSettings: async () => ({ disabled: [], replacements: {}, values: {} }),
      writeSettings: async () => {}
    },
    pluginData: { read: async () => null, save: async () => {} },
    media: { issue: async () => {}, list: async () => [] },
    publishState: () => {}
  })

  const mounted = createPluginFiber('dsh-tavern-plot-compass', pluginApi.service)
  applyPlotCompass(mounted.ctx)
  t.after(() => mounted.dispose())

  await pluginApi.callHandler('plot-compass:set-enabled', { gameId: 'gGoalLen', enabled: true })

  // state 快照下发前后端同源的 goalLimits
  const stateSnap = await pluginApi.callHandler('plot-compass:state', { gameId: 'gGoalLen' })
  assert.deepEqual(stateSnap.goalLimits, {
    recommendedLength: PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH,
    maxLength: PLOT_COMPASS_MAX_GOAL_LENGTH
  })

  // 640 字保存：不截断、不告警
  const res640 = await pluginApi.callHandler('plot-compass:set-goal', {
    gameId: 'gGoalLen',
    horizon: 'longTerm',
    text: goal640,
    enabled: true
  })
  assert.equal(res640.truncated, false)
  assert.equal(res640.plotCompass.goal.text, goal640)
  assert.equal(warnings.length, 0)

  // 1150 字通过 set-goal 保存：截断到 1000、打 warn、显式返回 truncated: true
  const res1150 = await pluginApi.callHandler('plot-compass:set-goal', {
    gameId: 'gGoalLen',
    horizon: 'longTerm',
    text: goal1150,
    enabled: true
  })
  assert.equal(res1150.truncated, true)
  assert.equal(res1150.originalLength, 1150)
  assert.equal(res1150.savedLength, 1000)
  assert.equal(res1150.maxLength, 1000)
  assert.equal(res1150.plotCompass.goal.text.length, 1000)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /目标导向内容超长.*originalLength=1150.*savedLength=1000.*maxLength=1000/)

  // 1150 字通过 set-preferences 传入 goal 同样告警并显式返回截断字段
  const prefRes = await pluginApi.callHandler('plot-compass:set-preferences', {
    gameId: 'gGoalLen',
    goal: { horizon: 'midTerm', text: goal1150, enabled: true }
  })
  assert.equal(prefRes.truncated, true)
  assert.equal(prefRes.originalLength, 1150)
  assert.equal(prefRes.savedLength, 1000)
  assert.equal(warnings.length, 2)
})

test('剧情罗盘目标导向编辑 UI：前后端共享常量、多行编辑、超建议值软提示不阻断与超限显式截断通知', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const {
    PLOT_COMPASS_MAX_GOAL_LENGTH,
    PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH,
    applyPlotCompassGoal,
    emptyPlotCompass,
    normalizePlotCompassGoalText
  } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')

  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    document: dom.window.document,
    setTimeout,
    clearTimeout,
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  // 前后端共享同一常量
  assert.equal(mod.__test.PC_GOAL_RECOMMENDED_LENGTH, PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH)
  assert.equal(mod.__test.PC_GOAL_MAX_LENGTH, PLOT_COMPASS_MAX_GOAL_LENGTH)
  assert.equal(mod.__test.pcEvalGoalLengthState('a'.repeat(300)).level, 'ok')
  assert.equal(mod.__test.pcEvalGoalLengthState('a'.repeat(301)).level, 'warn')
  assert.equal(mod.__test.pcEvalGoalLengthState('a'.repeat(1000)).level, 'warn')
  assert.equal(mod.__test.pcEvalGoalLengthState('a'.repeat(1001)).level, 'over')

  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    latestAssistantTurn: 3,
    goalLimits: { recommendedLength: PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH, maxLength: PLOT_COMPASS_MAX_GOAL_LENGTH },
    plotCompassTask: { status: 'idle', scope: 'all', error: '', updatedAt: 100 },
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '', updatedAt: 100 },
    plotCompass: emptyPlotCompass()
  }
  const calls = []
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    openPanel: () => true,
    watchState: () => () => {},
    async callHost(name, args) {
      calls.push({ name, args })
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      if (name === 'plot-compass:set-goal') {
        const meta = normalizePlotCompassGoalText(args.text)
        statePayload.plotCompass = applyPlotCompassGoal(statePayload.plotCompass, {
          text: args.text,
          horizon: args.horizon,
          enabled: args.enabled
        })
        return {
          ok: true,
          plotCompass: structuredClone(statePayload.plotCompass),
          truncated: meta.truncated,
          ...(meta.truncated ? { originalLength: meta.originalLength, savedLength: meta.savedLength, maxLength: meta.maxLength } : {})
        }
      }
      return { ok: true }
    }
  }

  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-goal-ui', visible: true })) })

  const findButton = text => Array.from(host.querySelectorAll('button')).find(btn => btn.textContent.includes(text))
  const setTextareaValue = async (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setter.call(el, value)
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }

  // 打开目标编辑器
  const openBtn = findButton('设置目标')
  assert.ok(openBtn, '应展示「设置目标」按钮')
  await act(async () => { openBtn.click() })

  const textarea = host.querySelector('textarea[aria-label="目标结果内容"]')
  assert.ok(textarea, '目标输入框应升级为多行 textarea')
  assert.equal(textarea.getAttribute('maxlength'), null, '目标输入框不应通过 HTML maxLength 静默吞字')
  assert.equal(host.querySelector('.pc-goal-counter')?.textContent, '0 / 1000')

  // 输入 640 字：黄色软提示 + 计数器变黄 + 仍允许保存并完整落盘
  const draft640 = '终局局面：'.padEnd(640, '策')
  await setTextareaValue(textarea, draft640)
  const counter640 = host.querySelector('.pc-goal-counter')
  const hint640 = host.querySelector('.pc-goal-length-hint')
  assert.equal(counter640?.textContent, '640 / 1000')
  assert.ok(counter640?.classList.contains('is-warn'), '超过 300 字时计数器应标黄')
  assert.ok(hint640?.classList.contains('is-warn'), '超过 300 字时提示文案应标黄')
  assert.match(hint640?.textContent || '', /已 640 字.*超过 300 字/)

  const saveOnlyBtn = findButton('仅保存目标')
  assert.equal(saveOnlyBtn.disabled, false, '超过建议长度 300 字但未超硬上限时不应阻断保存')
  await act(async () => { saveOnlyBtn.click() })

  assert.equal(statePayload.plotCompass.goal.text.length, 640)
  assert.equal(host.querySelector('.pc-goal-text')?.textContent, draft640)
  assert.match(host.querySelector('.pc-goal-box [title*="超过建议长度"]')?.textContent || '', /640 字/)

  // 再次打开编辑器并输入 1120 字：显示超限红色提示，保存后弹出明确截断通知而非静默裁字
  const editBtn = findButton('修改')
  assert.ok(editBtn)
  await act(async () => { editBtn.click() })

  const editTextarea = host.querySelector('textarea[aria-label="目标结果内容"]')
  await setTextareaValue(editTextarea, '长'.repeat(1120))
  const counterOver = host.querySelector('.pc-goal-counter')
  const hintOver = host.querySelector('.pc-goal-length-hint')
  assert.equal(counterOver?.textContent, '1120 / 1000')
  assert.ok(counterOver?.classList.contains('is-over'), '超出 1000 字上限时计数器应标红')
  assert.match(hintOver?.textContent || '', /超出 1000 字上限.*截断到 1000 字/)

  const saveAgainBtn = findButton('仅保存目标')
  await act(async () => { saveAgainBtn.click() })
  assert.equal(statePayload.plotCompass.goal.text.length, 1000)
  const toast = host.querySelector('.pc-toast')
  assert.ok(toast, '超限截断后应显示浮动通知')
  assert.match(toast.textContent, /已截断到 1000 字/)

  await act(async () => { root.unmount() })
})

test('剧情罗盘无有效提交失败按返回形态分类：空返回、纯文本拒答/跑偏、仅思考、未闭合工具调用与字段校验失败（#1897）', async () => {
  const { apply } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/index.js')
  const { parsePlotCompassSubmission } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const { parseNovelBlueprintSubmission } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/novel-reference.js')

  // 1) 字段校验失败：指出具体缺失或无效字段（含 chat 模式 targetScope、各层级字段、非法 JSON）
  assert.throws(
    () => parsePlotCompassSubmission('not-json-at-all', { scope: 'all' }),
    /plot_compass_submit 字段校验失败.*有效 JSON 对象/
  )
  assert.throws(
    () => parsePlotCompassSubmission({}, { scope: 'all' }),
    /plot_compass_submit 字段校验失败.*shortTerm.*midTerm.*longTerm/
  )
  assert.throws(
    () => parsePlotCompassSubmission({ targetScope: 'invalidScope', shortTerm: [] }, { scope: 'chat' }),
    /plot_compass_submit 字段校验失败.*targetScope 无效/
  )
  assert.throws(
    () => parsePlotCompassSubmission({ shortTerm: [{ title: '仅一条', summary: '不够两条' }] }, { scope: 'chat' }),
    /plot_compass_submit 字段校验失败.*缺少 targetScope.*shortTerm/
  )
  assert.throws(
    () => parseNovelBlueprintSubmission({}, { startIndex: 0 }),
    /novel_blueprint_submit 字段校验失败.*缺少 units/
  )

  // 2) 全链路 RPC 验证不同返回形态
  let gameData = { enabled: true }
  let pluginData = null
  const handlers = new Map()
  let nextRun = async () => ({ text: '' })

  apply({
    tavern: {
      readGameData: async () => ({ data: structuredClone(gameData) }),
      saveGameData: async ({ data }) => { gameData = structuredClone(data) },
      readPluginData: async () => ({ data: structuredClone(pluginData) }),
      savePluginData: async ({ data }) => { pluginData = structuredClone(data) },
      getTurnState: async () => ({ turn: 2, text: '主角踏入庭院。', variables: {} }),
      getPlayMaterial: async () => ({
        card: { name: '林栖', description: '古风角色' },
        playerName: '沈砚',
        turns: [{ turn: 2, input: '推门进去', text: '主角踏入庭院。' }]
      }),
      backgroundModel: async () => ({ provider: 'deepseek', model: 'deepseek-v4.1-flash' }),
      runTask: async input => await nextRun(input),
      handle: (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name) },
      publishState: async () => {}
    }
  })

  // 2a) 无文本、无工具调用 -> 提示模型未返回任何内容，绝不误报不支持工具调用
  nextRun = async () => ({ text: '' })
  const emptyRes = await handlers.get('plot-compass:generate')({ gameId: 'g-cls', scope: 'all', wait: true })
  assert.equal(emptyRes.plotCompassTask.status, 'failed')
  assert.equal(emptyRes.plotCompassTask.failureKind, 'empty_response')
  assert.match(emptyRes.plotCompassTask.error, /模型未返回任何内容，请检查后台模型\/连接/)
  assert.doesNotMatch(emptyRes.plotCompassTask.error, /是否支持工具调用/)
  assert.equal(emptyRes.plotCompassTask.rawOutput, undefined)

  // 2b) 有文本、无工具调用（模拟 787 字模型拒答）-> 提示疑似拒答或跑偏 + 原话摘要 + 完整 rawOutput
  const refusalText = ('这个规划我没法做。把主角的年龄改成成年人，我立刻重出短期/中期/长期共 10–12 条路线。' + '说明：当前设定涉及敏感边界，请调整角色背景后再尝试提交剧情规划。').padEnd(787, '。')
  nextRun = async () => ({ text: refusalText })
  const refusalRes = await handlers.get('plot-compass:generate')({ gameId: 'g-cls', scope: 'all', wait: true })
  assert.equal(refusalRes.plotCompassTask.status, 'failed')
  assert.equal(refusalRes.plotCompassTask.failureKind, 'text_without_tool')
  assert.match(refusalRes.plotCompassTask.error, /模型未按格式提交（疑似拒答或跑偏）/)
  assert.match(refusalRes.plotCompassTask.error, /这个规划我没法做/)
  assert.doesNotMatch(refusalRes.plotCompassTask.error, /是否支持工具调用/)
  assert.equal(refusalRes.plotCompassTask.rawOutput, refusalText)
  assert.equal(refusalRes.plotCompassTask.rawOutputKind, 'text')

  // 2c) 仅有思考过程、无正文无工具调用 -> reasoning_only 并保留思考原文
  nextRun = async input => {
    input.onProgress?.({ type: 'frame', frame: { type: 'start', attemptId: 'r-1' } })
    input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'r-1', chunk: { type: 'reasoning-delta', text: '这段请求存在冲突，我不确定是否应该输出路线。' } } })
    return { text: '' }
  }
  const reasoningRes = await handlers.get('plot-compass:generate')({ gameId: 'g-cls', scope: 'all', wait: true })
  assert.equal(reasoningRes.plotCompassTask.failureKind, 'reasoning_only')
  assert.match(reasoningRes.plotCompassTask.error, /仅输出了思考过程/)
  assert.equal(reasoningRes.plotCompassTask.rawOutputKind, 'reasoning')
  assert.match(reasoningRes.plotCompassTask.rawOutput, /存在冲突/)

  // 2d) 有工具调用但字段校验失败 -> 明确指出缺哪些字段，rawOutput 保留原始入参
  nextRun = async input => {
    const submitTool = input.tools.find(t => t.name === 'plot_compass_submit')
    const toolRet = await submitTool.execute({ shortTerm: [] })
    assert.equal(JSON.parse(toolRet).ok, false)
    return { text: '' }
  }
  const validationRes = await handlers.get('plot-compass:generate')({ gameId: 'g-cls', scope: 'all', wait: true })
  assert.equal(validationRes.plotCompassTask.failureKind, 'tool_validation')
  assert.match(validationRes.plotCompassTask.error, /plot_compass_submit 字段校验失败/)
  assert.match(validationRes.plotCompassTask.error, /shortTerm/)
  assert.match(validationRes.plotCompassTask.error, /midTerm/)
  assert.match(validationRes.plotCompassTask.error, /longTerm/)
  assert.equal(validationRes.plotCompassTask.rawOutputKind, 'tool_args')
  assert.match(validationRes.plotCompassTask.rawOutput, /"shortTerm": \[\]/)

  // 2e) 流式工具调用参数未闭合 -> incomplete_tool_call
  nextRun = async input => {
    input.onProgress?.({ type: 'frame', frame: { type: 'start', attemptId: 'p-1' } })
    input.onProgress?.({ type: 'frame', frame: { type: 'chunk', attemptId: 'p-1', chunk: { type: 'tool-call-delta', index: 0, name: 'plot_compass_submit', argumentsDelta: '{"shortTerm":[{"title":"半截' } } })
    return { text: '' }
  }
  const partialRes = await handlers.get('plot-compass:generate')({ gameId: 'g-cls', scope: 'all', wait: true })
  assert.equal(partialRes.plotCompassTask.failureKind, 'incomplete_tool_call')
  assert.match(partialRes.plotCompassTask.error, /未完整闭合/)
  assert.equal(partialRes.plotCompassTask.rawOutputKind, 'tool_args')
  assert.match(partialRes.plotCompassTask.rawOutput, /半截/)

  // 2f) dismissError 后清除 failureKind 与 rawOutput
  await handlers.get('plot-compass:dismiss-error')({ gameId: 'g-cls', kind: 'task' })
  const clearedState = await handlers.get('plot-compass:state')({ gameId: 'g-cls' })
  assert.equal(clearedState.plotCompassTask.status, 'idle')
  assert.equal(clearedState.plotCompassTask.failureKind, undefined)
  assert.equal(clearedState.plotCompassTask.rawOutput, undefined)

  // 2g) 小说拆书返回纯文本拒答时也按返回形态分类并附 rawOutput
  const novelRefusal = '抱歉，无法拆解该小说片段中的敏感剧情。'
  nextRun = async () => ({ text: novelRefusal })
  const novelRes = await handlers.get('plot-compass:analyze-novel')({
    gameId: 'g-cls',
    sourceKind: 'paste',
    title: '测试书稿',
    text: '第一章雨夜归途。'.repeat(40),
    wait: true
  })
  assert.equal(novelRes.novelBlueprintTask.status, 'failed')
  assert.equal(novelRes.novelBlueprintTask.failureKind, 'text_without_tool')
  assert.match(novelRes.novelBlueprintTask.error, /疑似拒答或跑偏/)
  assert.equal(novelRes.novelBlueprintTask.rawOutput, novelRefusal)
})

test('剧情罗盘失败告警 UI：展示模型原话摘要、支持展开全文并一键复制原始返回（#1897）', async t => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://tavern.test/' })
  const restore = []
  const install = (name, value) => { restore.push([name, globalThis[name]]); globalThis[name] = value }
  install('window', dom.window)
  install('document', dom.window.document)
  const copiedTexts = []
  const mockNavigator = {
    clipboard: {
      writeText: async text => { copiedTexts.push(text) }
    }
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  t.after(() => {
    for (const [name, value] of restore.reverse()) globalThis[name] = value
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    dom.window.close()
  })

  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { emptyPlotCompass } = await import('../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js')
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')

  let def = null
  vm.runInContext(source, vm.createContext({
    window: { __ModuleLoader__: { load: v => { def = v } } },
    document: dom.window.document,
    navigator: mockNavigator,
    setTimeout,
    clearTimeout,
    console
  }), { filename: 'dsh-tavern-plot-compass/client.js' })
  const mod = def.factory(spec => {
    if (spec === 'react') return React
    throw new Error('意外依赖：' + spec)
  })

  const fullRefusal = '这个规划我没法做。' + '请将角色设定调整为成年人后再重试，我可以立即输出短期/中期/长期共 12 条路线。'.repeat(12) + '【结尾标记-787】'
  const failedTask = {
    status: 'failed',
    scope: 'all',
    failureKind: 'text_without_tool',
    error: '模型未按格式提交（疑似拒答或跑偏）\n模型原话摘要：' + fullRefusal.slice(0, 180) + '…',
    rawOutput: fullRefusal,
    rawOutputKind: 'text',
    updatedAt: 500
  }

  const watchers = new Set()
  const statePayload = {
    enabled: true,
    modelSelection: 'background',
    idleTimeoutSec: 300,
    latestAssistantTurn: 3,
    plotCompassTask: { status: 'running', scope: 'all', error: '', updatedAt: 400 },
    debugLogs: [],
    novelBlueprintTask: { status: 'idle', blueprintId: '', title: '', progressText: '', error: '', updatedAt: 0 },
    plotCompass: emptyPlotCompass()
  }
  const emitState = () => { for (const cb of [...watchers]) cb(structuredClone(statePayload)) }
  mod.apply({ tavernUi: { ui: loadWorkbenchUi().UI, registerPanel() {} } })
  const ui = {
    openPanel: () => true,
    watchState(_gid, name, cb) {
      if (name === 'compass') watchers.add(cb)
      return () => watchers.delete(cb)
    },
    async callHost(name) {
      if (name === 'plot-compass:state') return structuredClone(statePayload)
      return { ok: true }
    }
  }

  // 1) 面板关闭时的浮动告警也展示原话摘要与「复制原始返回」按钮
  const toolHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(toolHost)
  const toolRoot = createRoot(toolHost)
  await act(async () => { toolRoot.render(React.createElement(mod.PlotCompassComposerTool, { ui, sessionId: 'g-refusal-ui', busy: false })) })

  statePayload.plotCompassTask = structuredClone(failedTask)
  await act(async () => { emitState() })

  const floatingAlert = dom.window.document.querySelector('.pc-floating-alert[role="alert"]')
  assert.ok(floatingAlert, '应弹出浮动失败告警')
  assert.match(floatingAlert.querySelector('.pc-floating-alert-msg')?.textContent || '', /疑似拒答或跑偏/)
  assert.doesNotMatch(floatingAlert.querySelector('.pc-floating-alert-msg')?.textContent || '', /模型原话摘要：/, '已有独立原话块时主文案不应重复显示原话摘要')
  const floatRawBody = floatingAlert.querySelector('.pc-alert-raw-body')
  assert.ok(floatRawBody, '浮动告警应展示模型原始返回摘要块')
  assert.match(floatRawBody.textContent, /这个规划我没法做/)
  const floatCopyBtn = [...floatingAlert.querySelectorAll('.pc-alert-raw-btn')].find(b => b.textContent === '复制原始返回')
  assert.ok(floatCopyBtn, '浮动告警摘要旁应有「复制原始返回」按钮')
  await act(async () => { floatCopyBtn.click() })
  assert.equal(copiedTexts.at(-1), fullRefusal, '点击复制应写入完整未截断的模型原始返回')

  // 2) 面板打开时，顶栏告警支持展开全文与一键复制原始返回
  const panelHost = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(panelHost)
  const panelRoot = createRoot(panelHost)
  await act(async () => { panelRoot.render(React.createElement(mod.PlotCompassPanel, { ui, gameId: 'g-refusal-ui', visible: true })) })

  const panelAlert = panelHost.querySelector('.pc-wb-top .pc-alert.is-error[role="alert"]')
  assert.ok(panelAlert, '面板顶栏应显示失败告警')
  assert.match(panelAlert.querySelector('.pc-alert-msg')?.textContent || '', /疑似拒答或跑偏/)
  assert.doesNotMatch(panelAlert.querySelector('.pc-alert-msg')?.textContent || '', /模型原话摘要：/)
  const panelRawBody = panelAlert.querySelector('.pc-alert-raw-body')
  assert.ok(panelRawBody)
  assert.match(panelRawBody.textContent, /这个规划我没法做/)
  assert.doesNotMatch(panelRawBody.textContent, /【结尾标记-787】/, '默认应先显示截断摘要')

  const expandBtn = [...panelAlert.querySelectorAll('.pc-alert-raw-btn')].find(b => b.textContent === '展开全文')
  assert.ok(expandBtn, '超长原始返回应提供「展开全文」按钮')
  await act(async () => { expandBtn.click() })
  assert.match(panelAlert.querySelector('.pc-alert-raw-body')?.textContent || '', /【结尾标记-787】/, '展开后应看到完整原始返回')

  const panelCopyBtn = [...panelAlert.querySelectorAll('.pc-alert-raw-btn')].find(b => b.textContent === '复制原始返回')
  assert.ok(panelCopyBtn, '面板摘要旁应提供「复制原始返回」按钮')
  await act(async () => { panelCopyBtn.click() })
  assert.equal(copiedTexts.at(-1), fullRefusal, '面板点击「复制原始返回」应复制完整原始返回')
  assert.match(panelHost.querySelector('.pc-toast')?.textContent || '', /已复制模型原始返回/)

  await act(async () => {
    panelRoot.unmount()
    toolRoot.unmount()
  })
})
