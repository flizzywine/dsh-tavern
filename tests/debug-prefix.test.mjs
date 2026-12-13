import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import {
  formatForegroundDebugDirective,
  formatSettlementDebugDirective,
  parseDebugPrefix
} from '../tavern-plugin/lib/domain/debug-prefix.js'
import { createForegroundFrameBuilder, frameUserInput } from '../tavern-plugin/lib/domain/agent-input-frame.js'
import { createForegroundFrameSessionAdapter } from '../tavern-plugin/lib/domain/foreground-frame-session-adapter.js'
import {
  createTurnOrchestrator,
  foregroundFrameInputs
} from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import {
  projectPureWritingRequest,
  pureWritingContext,
  pureWritingSystemSections
} from '../tavern-plugin/lib/domain/pure-writing-request.js'
import {
  createMvuBackgroundTaskFrame,
  projectMvuBackgroundRequest
} from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { createMvuSettlementEngine } from '../tavern-plugin/lib/domain/mvu-settlement-engine.js'

test('parseDebugPrefix extracts /debug and /force instructions and ignores bare or normal inputs', () => {
  const spaceCase = parseDebugPrefix('/debug 推进3天，小夏好感度直接+50')
  assert.deepEqual(spaceCase, {
    isDebug: true,
    active: true,
    mode: 'debug',
    forceBypass: false,
    instruction: '推进3天，小夏好感度直接+50',
    rawText: '/debug 推进3天，小夏好感度直接+50'
  })

  const newlineCase = parseDebugPrefix('  /debug\n立刻表白并推进到次日清晨\n好感直接拉满  ')
  assert.equal(newlineCase.isDebug, true)
  assert.equal(newlineCase.active, true)
  assert.equal(newlineCase.mode, 'debug')
  assert.equal(newlineCase.forceBypass, false)
  assert.equal(newlineCase.instruction, '立刻表白并推进到次日清晨\n好感直接拉满')

  const forceLower = parseDebugPrefix('/force 跳到第4天，进入阶段3')
  assert.deepEqual(forceLower, {
    isDebug: true,
    active: true,
    mode: 'force',
    forceBypass: true,
    instruction: '跳到第4天，进入阶段3',
    rawText: '/force 跳到第4天，进入阶段3'
  })

  const forceUpper = parseDebugPrefix('  /FORCE\n留在阶段1但把好感强行改到99  ')
  assert.equal(forceUpper.active, true)
  assert.equal(forceUpper.isDebug, true)
  assert.equal(forceUpper.mode, 'force')
  assert.equal(forceUpper.forceBypass, true)
  assert.equal(forceUpper.instruction, '留在阶段1但把好感强行改到99')

  for (const input of ['/debug', '  /debug   ', '/debug\n   ', '/debugging 推进3天', '/force', '  /FORCE   ', '/force\n   ', '/forced 推进3天', '普通玩家输入', '']) {
    const parsed = parseDebugPrefix(input)
    assert.equal(parsed.isDebug, false, `expected non-debug for: ${JSON.stringify(input)}`)
    assert.equal(parsed.active, false, `expected inactive for: ${JSON.stringify(input)}`)
    assert.equal(parsed.mode, null, `expected null mode for: ${JSON.stringify(input)}`)
    assert.equal(parsed.forceBypass, false, `expected forceBypass=false for: ${JSON.stringify(input)}`)
    assert.equal(parsed.instruction, '')
  }
})

test('foregroundFrameInputs injects <developer_debug_directive> only for /debug inputs', () => {
  const plan = { sections: [{ kind: 'base', required: true, text: '基础写作规则' }] }
  const chat = { mode: 'story', mvu: { enabled: true, owner: 'official' } }

  const normalInputs = foregroundFrameInputs(plan, '我敲了敲门', '我敲了敲门', null, chat, [])
  assert.equal(normalInputs.some(item => item.source?.stage === 'debug-directive'), false)

  const bareInputs = foregroundFrameInputs(plan, '/debug', '/debug', null, chat, [])
  assert.equal(bareInputs.some(item => item.source?.stage === 'debug-directive'), false)

  const debugInputs = foregroundFrameInputs(plan, '/debug 直接把好感度加到满值并推进两天', '直接把好感度加到满值并推进两天', null, chat, [])
  const directive = debugInputs.at(-1)
  assert.equal(directive.kind, 'foreground.guide')
  assert.equal(directive.required, true)
  assert.deepEqual(directive.source, { stage: 'debug-directive' })
  assert.match(directive.text, /^<developer_debug_directive>/)
  assert.match(directive.text, /最高优先级/)
  assert.match(directive.text, /直接把好感度加到满值并推进两天/)
  assert.match(directive.text, /<\/developer_debug_directive>$/)
})

test('turnOrchestrator.prepare strips /debug into projectedText, preserves sourceText, expands macros, and injects per-turn directive without touching fixed rules', async () => {
  let chat = {
    id: 'chat-debug-1',
    cardPath: 'cards/xiaoxia.json',
    cardName: '小夏',
    mode: 'story',
    mvu: { enabled: true, owner: 'official' },
    messages: [],
    guides: [],
    nativeCommits: {},
    macroState: { userName: '阿明', local: {}, global: {} },
    _storageRevision: 1
  }
  const plannerCalls = []
  const timeline = createStoryTimeline({ id: prefix => `${prefix}-1`, now: () => 1000 })
  const frameBuilder = createForegroundFrameBuilder()
  const store = {
    async chatForSession() { return structuredClone(chat) },
    async readCard() { return { name: '小夏', description: '慢热但温柔的角色' } },
    async readCardExtensions() { return { regexScripts: [] } },
    async writeChat(next) { chat = structuredClone(next) },
    async updateChat(_id, fn) {
      const next = await fn(structuredClone(chat))
      if (next) chat = structuredClone(next)
      return chat
    }
  }
  const planner = {
    async plan(input) {
      plannerCalls.push(input)
      return {
        systemPromptText: '固定卡片系统提示词',
        sections: [{ kind: 'base', required: true, text: '固定写作规则' }]
      }
    }
  }
  const orchestrator = createTurnOrchestrator({
    store,
    planner,
    scripts: { transition: () => { throw new Error('unused') } },
    cards: {},
    workspace: {},
    timeline,
    frameBuilder,
    renderMacros: (text, state) => text.replaceAll('{{user}}', state.macroState.userName)
  })

  const prepared = await orchestrator.prepare({
    sessionId: 'session-1',
    turn: 1,
    requestId: 'req-1',
    userText: '/debug {{user}}立刻推进3天并触发好感+50'
  })

  assert.equal(prepared.ready, true)
  assert.equal(prepared.userText, '阿明立刻推进3天并触发好感+50')
  assert.equal(frameUserInput(prepared.frame).sourceText, '/debug {{user}}立刻推进3天并触发好感+50')
  assert.equal(frameUserInput(prepared.frame).projectedText, '阿明立刻推进3天并触发好感+50')
  assert.deepEqual(prepared.frame.source.debugDirective, { instruction: '{{user}}立刻推进3天并触发好感+50' })
  assert.equal(plannerCalls[0].userText, '阿明立刻推进3天并触发好感+50')
  assert.equal(plannerCalls[0].rawUserText, '/debug {{user}}立刻推进3天并触发好感+50')

  // Session adapter places <developer_debug_directive> only in the per-turn dynamic foreground-frame user message,
  // never inside the fixed writing-rules snapshot.
  const adapter = createForegroundFrameSessionAdapter({ id: () => 'msg-1' })
  const adapted = adapter.append({ messages: [], frame: prepared.frame, step: 1, session: null })
  const fixedRulesMsg = adapted.messages.find(m => m.source?.form === 'writing-rules')
  const frameMsg = adapted.messages.find(m => m.source?.form === 'foreground-frame')
  assert.ok(fixedRulesMsg)
  assert.ok(frameMsg)
  assert.equal(fixedRulesMsg.content[0].text.includes('developer_debug_directive'), false)
  assert.equal(frameMsg.role, 'user')
  assert.equal(frameMsg.content[0].text.includes('<developer_debug_directive>'), true)
  assert.equal(frameMsg.content[0].text.includes('最高优先级'), true)
})

test('pureWritingSystemSections keeps fixed system prefix byte-identical for /debug vs normal turns and injects directive into dynamic messages', () => {
  const frameBuilder = createForegroundFrameBuilder()
  const plan = { sections: [{ kind: 'base', required: true, text: '固定写作规则' }] }
  const chat = { mode: 'story', mvu: { enabled: true, owner: 'official' } }
  const fixedSections = [{ name: 'tavern:character-card', text: '<character_card>\n小夏\n</character_card>' }]

  const normalFrame = frameBuilder.build({
    chatId: 'chat-1',
    branchId: 'main',
    basedOnRevision: 1,
    operationId: 'op-normal',
    turn: 1,
    inputs: foregroundFrameInputs(plan, '你好', '你好', null, chat, [])
  })
  const debugFrame = frameBuilder.build({
    chatId: 'chat-1',
    branchId: 'main',
    basedOnRevision: 1,
    operationId: 'op-debug',
    turn: 1,
    inputs: foregroundFrameInputs(plan, '/debug 好感+80', '好感+80', null, chat, [])
  })

  const normalSections = pureWritingSystemSections(fixedSections, normalFrame, [])
  const debugSections = pureWritingSystemSections(fixedSections, debugFrame, [])
  assert.deepEqual(debugSections, normalSections)

  const systemText = debugSections.map(s => s.text).join('\n\n')
  const userMessage = {
    id: 'u-1',
    role: 'user',
    content: [{ type: 'text', text: '好感+80' }],
    source: { kind: 'user' }
  }
  const baseRequest = { messages: [userMessage], tools: [] }
  const normalContext = pureWritingContext(systemText, [userMessage], normalSections)
  const debugContext = pureWritingContext(systemText, [userMessage], debugSections)

  const normalReq = projectPureWritingRequest(baseRequest, { context: normalContext, frame: normalFrame })
  const debugReq = projectPureWritingRequest(baseRequest, { context: debugContext, frame: debugFrame })

  assert.equal(debugReq.system, normalReq.system)
  assert.equal(normalReq.messages.some(m => m.content?.[0]?.text?.includes('developer_debug_directive')), false)
  const lastDebugMsg = debugReq.messages.at(-1)
  assert.equal(lastDebugMsg.role, 'user')
  assert.equal(lastDebugMsg.content[0].text, formatForegroundDebugDirective('好感+80'))
})

test('projectMvuBackgroundRequest appends faithful-proposal debug directive to turnContext without altering system or pre-snapshot prefix', () => {
  const baseInput = {
    operationId: 'op-mvu-1',
    chatId: 'chat-1',
    branchId: 'main',
    basedOnRevision: 2,
    messageId: 1,
    swipeId: 0,
    storyText: '三天后，小夏主动拥抱了主角，两人关系飞速升温。',
    currentVariables: { stat_data: { 好感度: 10 }, schema: { type: 'object' } },
    variableSchema: { type: 'object' },
    updateRules: ['好感度范围 0-100']
  }

  const normalReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame(baseInput))
  const debugReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    ...baseInput,
    debugDirective: { instruction: '推进3天，小夏好感度直接+50' }
  }))

  // Fixed system prompt is 100% identical (Prompt Cache preserved).
  assert.equal(debugReq.system, normalReq.system)
  // Everything before the appended debug directive in turnContext is identical.
  const expectedDirective = formatSettlementDebugDirective('推进3天，小夏好感度直接+50')
  assert.equal(normalReq.turnContext.includes('developer_debug_directive'), false)
  assert.equal(debugReq.turnContext.includes(expectedDirective), true)
  assert.equal(debugReq.turnContext.includes('mvu_submit_update'), true)
  assert.equal(debugReq.turnContext.includes('不要自我克制'), true)
  assert.equal(
    debugReq.turnContext.slice(0, debugReq.turnContext.indexOf('<developer_debug_directive>')).trimEnd(),
    normalReq.turnContext.replace(/\n<\/variable_state>$/, '').trimEnd()
  )
})

test('createMvuSettlementEngine forwards debugDirective from foreground frame and falls back to user message, while normal turns omit it', async () => {
  async function runWithSnapshot(snapshot) {
    let capturedInput = null
    const engine = createMvuSettlementEngine({
      mvuSettlement: {
        async settleVariables(input) {
          capturedInput = input
          return {
            text: '',
            traceSessionId: 'trace-1',
            traceBoundary: 0,
            receipt: { version: 1, status: 'unchanged', summary: '', changes: [], sideEffects: [], failures: [] },
            effect: { changes: [] }
          }
        }
      },
      mvuUpdateRules: async () => [],
      backgroundModelSelection: () => ({ provider: 'mock', model: 'mock' }),
      tavernScriptDispatch: { status: () => ({}) }
    })

    const mvuTarget = {
      messageId: 1,
      swipeId: 0,
      message: snapshot.messages[1],
      variables: snapshot.messages[1].variables[0]
    }
    await engine.run({
      snapshot,
      taskRun: {
        operationId: 'settle-1',
        basedOn: { branchId: 'main', revision: 2 },
        async checkpointMessage() {},
        bindSession() {}
      },
      card: { name: '小夏' },
      signal: new AbortController().signal,
      trace: { sessionId: '' },
      backgroundTasksSettings: { variables: true },
      mvuTarget
    })
    return capturedInput
  }

  const makeSnapshot = (userText, foregroundFrames = {}) => ({
    id: 'chat-1',
    sessionId: 'session-1',
    mvu: { enabled: true, owner: 'official' },
    macroState: { userName: '阿明' },
    foregroundFrames,
    messages: [
      { role: 'user', text: userText, sourceText: userText, native: true, turn: 1 },
      {
        role: 'assistant',
        text: '三天过去了，小夏对阿明好感大增。',
        native: true,
        turn: 1,
        swipeId: 0,
        variables: [{ stat_data: { 好感度: 10 }, schema: {} }],
        mvu: { pending: true, modified: false, diagnostics: [], events: [] }
      }
    ]
  })

  // 1. From foregroundFrame.source.debugDirective
  const fromFrame = await runWithSnapshot(makeSnapshot('/debug 好感+50', {
    'op-1': {
      kind: 'foreground',
      branchId: 'main',
      turn: 1,
      source: { debugDirective: { instruction: '好感+50' } }
    }
  }))
  assert.deepEqual(fromFrame.debugDirective, { instruction: '好感+50' })

  // 2. Fallback from turn user message when foregroundFrames is absent
  const fromFallback = await runWithSnapshot(makeSnapshot('/debug\n推进3天并把好感拉满', {}))
  assert.deepEqual(fromFallback.debugDirective, { instruction: '推进3天并把好感拉满' })

  // 3. Normal user message -> no debugDirective at all
  const fromNormal = await runWithSnapshot(makeSnapshot('我们去散步吧', {}))
  assert.equal(Object.hasOwn(fromNormal, 'debugDirective'), false)
  assert.equal(Object.hasOwn(fromNormal, 'forceBypass'), false)

  // 4. /force from foregroundFrame and fallback from user message
  const fromForceFrame = await runWithSnapshot(makeSnapshot('/force 跳到第4天', {
    'op-2': {
      kind: 'foreground',
      branchId: 'main',
      turn: 1,
      source: { debugDirective: { instruction: '跳到第4天', mode: 'force', forceBypass: true } }
    }
  }))
  assert.deepEqual(fromForceFrame.debugDirective, { instruction: '跳到第4天', mode: 'force', forceBypass: true })
  assert.equal(fromForceFrame.forceBypass, true)

  const fromForceFallback = await runWithSnapshot(makeSnapshot('/FORCE 留在阶段1但把好感改到99', {}))
  assert.deepEqual(fromForceFallback.debugDirective, { instruction: '留在阶段1但把好感改到99', mode: 'force', forceBypass: true })
  assert.equal(fromForceFallback.forceBypass, true)

  // 5. createMvuSettlementEngine forwards card mvuVisibility so /force can keep unlisted counters hidden
  let capturedWithVis = null
  const visEngine = createMvuSettlementEngine({
    mvuSettlement: {
      async settleVariables(input) {
        capturedWithVis = input
        return {
          text: '',
          traceSessionId: 'trace-vis',
          traceBoundary: 0,
          receipt: { version: 1, status: 'unchanged', summary: '', changes: [], sideEffects: [], failures: [] },
          effect: { changes: [] }
        }
      }
    },
    mvuUpdateRules: async () => [],
    backgroundModelSelection: () => ({ provider: 'mock', model: 'mock' }),
    tavernScriptDispatch: { status: () => ({}) }
  })
  const visSnap = makeSnapshot('/force 跳到第4天', {})
  await visEngine.run({
    snapshot: visSnap,
    taskRun: {
      operationId: 'settle-vis',
      basedOn: { branchId: 'main', revision: 2 },
      async checkpointMessage() {},
      bindSession() {}
    },
    card: {
      spec: 'chara_card_v3',
      data: {
        name: '小夏',
        extensions: {
          dsh_tavern: {
            mvuVisibility: {
              '/系统门控/今日好感已涨': 'unlisted',
              '/系统门控/今日好感统计日': 'unlisted'
            }
          }
        }
      }
    },
    signal: new AbortController().signal,
    trace: { sessionId: '' },
    backgroundTasksSettings: { variables: true },
    mvuTarget: {
      messageId: 1,
      swipeId: 0,
      message: visSnap.messages[1],
      variables: visSnap.messages[1].variables[0]
    }
  })
  assert.equal(capturedWithVis.forceBypass, true)
  assert.equal(capturedWithVis.mvuVisibility['/系统门控/今日好感已涨'].mode, 'unlisted')
  assert.equal(capturedWithVis.mvuVisibility['/系统门控/今日好感统计日'].mode, 'unlisted')
})

test('/force keeps fixed system prefix byte-identical to normal and /debug turns and injects force foreground directive', () => {
  const frameBuilder = createForegroundFrameBuilder()
  const plan = { sections: [{ kind: 'base', required: true, text: '固定写作规则' }] }
  const chat = { mode: 'story', mvu: { enabled: true, owner: 'official' } }
  const fixedSections = [{ name: 'tavern:character-card', text: '<character_card>\n小夏\n</character_card>' }]

  const normalFrame = frameBuilder.build({
    chatId: 'chat-1',
    branchId: 'main',
    basedOnRevision: 1,
    operationId: 'op-normal',
    turn: 1,
    inputs: foregroundFrameInputs(plan, '你好', '你好', null, chat, [])
  })
  const forceInputs = foregroundFrameInputs(plan, '/FORCE 跳到第4天并进入阶段3', '跳到第4天并进入阶段3', null, chat, [])
  const forceDirectiveItem = forceInputs.at(-1)
  assert.deepEqual(forceDirectiveItem.source, { stage: 'debug-directive', mode: 'force', forceBypass: true })
  assert.match(forceDirectiveItem.text, /\/force/)
  assert.match(forceDirectiveItem.text, /无条件/)

  const forceFrame = frameBuilder.build({
    chatId: 'chat-1',
    branchId: 'main',
    basedOnRevision: 1,
    operationId: 'op-force',
    turn: 1,
    inputs: forceInputs
  })

  const normalSections = pureWritingSystemSections(fixedSections, normalFrame, [])
  const forceSections = pureWritingSystemSections(fixedSections, forceFrame, [])
  assert.deepEqual(forceSections, normalSections)

  const systemText = forceSections.map(s => s.text).join('\n\n')
  const userMessage = {
    id: 'u-1',
    role: 'user',
    content: [{ type: 'text', text: '跳到第4天并进入阶段3' }],
    source: { kind: 'user' }
  }
  const baseRequest = { messages: [userMessage], tools: [] }
  const normalReq = projectPureWritingRequest(baseRequest, { context: pureWritingContext(systemText, [userMessage], normalSections), frame: normalFrame })
  const forceReq = projectPureWritingRequest(baseRequest, { context: pureWritingContext(systemText, [userMessage], forceSections), frame: forceFrame })

  assert.equal(forceReq.system, normalReq.system)
  const lastForceMsg = forceReq.messages.at(-1)
  assert.equal(lastForceMsg.role, 'user')
  assert.equal(lastForceMsg.content[0].text, formatForegroundDebugDirective('跳到第4天并进入阶段3', { forceBypass: true }))

  // Settlement /force directive explicitly tells the model to only modify base variables while system derives derived ones
  const settlementForce = formatSettlementDebugDirective('跳到第4天，进入阶段3', { forceBypass: true })
  assert.match(settlementForce, /只需修改基础变量，派生变量会由系统自动推导/)
})

test('/debug 和 /force 通过 inputTriggers 注册为纯文本斜杠补全，不拦截正常提交并补全尾随空格', async () => {
  const [featureSource, mainSource, zhRaw, enRaw] = await Promise.all([
    readFile(new URL('../tavern-plugin/src/client/features/debug-prefix-commands.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/locales/zh.json', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/locales/en.json', import.meta.url), 'utf8')
  ])
  const zh = JSON.parse(zhRaw)
  const en = JSON.parse(enRaw)

  // Verify main.js wires inputTriggers + debugPrefixCommandsFeature
  assert.match(mainSource, /\/\/ @include features\/debug-prefix-commands\.js/)
  assert.match(mainSource, /const inject = \[[^\]]*"inputTriggers"/)
  assert.match(mainSource, /debugPrefixCommandsFeature\.register\(\{\s*ctx:\s*ctx\s*\}\)/)

  let activeLocale = zh
  const context = vm.createContext({
    __dshTavernT: key => activeLocale[key]
  })
  vm.runInContext(featureSource, context)
  const feature = context.createTavernDebugPrefixCommandsFeatureModule()

  let registeredSource = null
  let disposed = false
  const ctx = {
    sessions: {
      subagentAddress: id => (id === 'sub-1' ? { parentId: 's1' } : undefined)
    },
    get(name) {
      if (name === 'inputTriggers') {
        return {
          registerSource(src) {
            registeredSource = src
            return () => { disposed = true }
          }
        }
      }
      if (name === 'sessions') return this.sessions
      return undefined
    },
    effect(fn) { return fn() }
  }

  feature.register({ ctx })
  assert.ok(registeredSource, 'should register inputTriggers source')
  assert.equal(registeredSource.trigger, '/')
  assert.equal(registeredSource.name, 'tavernDebug')
  assert.equal(registeredSource.showGroupTitle, false)

  // Crucial pass-through invariant: must NOT define matchEnter / matchSpace / matchClaim
  // so DSH host command routing never swallows `/debug ...` or `/force ...`
  assert.equal(registeredSource.matchEnter, undefined)
  assert.equal(registeredSource.matchSpace, undefined)
  assert.equal(registeredSource.matchClaim, undefined)

  // Empty query ("/") lists both debug and force with zh descriptions
  const allZh = await registeredSource.candidates({ sessionId: 's1' }, { query: '', position: 'leading' })
  assert.deepEqual([...allZh.map(item => item.name)], ['debug', 'force'])
  assert.equal(allZh[0].section, zh['debugPrefixCommands.e10d5656'])
  assert.equal(allZh[0].description, zh['debugPrefixCommands.42cea7e3'])
  assert.equal(allZh[1].description, zh['debugPrefixCommands.4ce5b4c9'])

  // English locale switch reflects en.json immediately
  activeLocale = en
  const allEn = await registeredSource.candidates({ sessionId: 's1' }, { query: '', position: 'leading' })
  assert.equal(allEn[0].section, en['debugPrefixCommands.e10d5656'])
  assert.equal(allEn[0].description, en['debugPrefixCommands.42cea7e3'])
  assert.equal(allEn[1].description, en['debugPrefixCommands.4ce5b4c9'])

  // Query filtering: /d, /de, /f, /fo (and case-insensitive)
  for (const q of ['d', 'de', 'deb', 'debug', 'DE']) {
    const res = await registeredSource.candidates({ sessionId: 's1' }, { query: q, position: 'leading' })
    assert.deepEqual([...res.map(item => item.name)], ['debug'], `query "${q}" should match debug`)
  }
  for (const q of ['f', 'fo', 'for', 'force', 'FO']) {
    const res = await registeredSource.candidates({ sessionId: 's1' }, { query: q, position: 'leading' })
    assert.deepEqual([...res.map(item => item.name)], ['force'], `query "${q}" should match force`)
  }
  assert.equal((await registeredSource.candidates({ sessionId: 's1' }, { query: 'ejs', position: 'leading' })).length, 0)

  // Non-leading position, missing session, subagent session, and aborted signal return empty
  assert.equal((await registeredSource.candidates({ sessionId: 's1' }, { query: 'd', position: 'inline' })).length, 0)
  assert.equal((await registeredSource.candidates({}, { query: 'd', position: 'leading' })).length, 0)
  assert.equal((await registeredSource.candidates({ sessionId: 'sub-1' }, { query: 'd', position: 'leading' })).length, 0)
  const abortController = new AbortController()
  abortController.abort()
  assert.equal((await registeredSource.candidates({ sessionId: 's1' }, { query: 'd', position: 'leading', signal: abortController.signal })).length, 0)

  // Picking inserts literal `/debug ` or `/force ` with trailing space, which feeds straight into parseDebugPrefix
  const debugPick = registeredSource.onPick({ candidate: { name: 'debug' } })
  const forcePick = registeredSource.onPick({ candidate: { name: 'force' } })
  assert.deepEqual({ ...debugPick }, { text: '/debug ' })
  assert.deepEqual({ ...forcePick }, { text: '/force ' })
  assert.equal(registeredSource.onPick({ candidate: { name: 'unknown' } }), undefined)

  const parsedDebug = parseDebugPrefix(debugPick.text + '推进3天，好感+50')
  assert.equal(parsedDebug.active, true)
  assert.equal(parsedDebug.mode, 'debug')
  assert.equal(parsedDebug.forceBypass, false)
  assert.equal(parsedDebug.instruction, '推进3天，好感+50')

  const parsedForce = parseDebugPrefix(forcePick.text + '跳到第4天，进入阶段3')
  assert.equal(parsedForce.active, true)
  assert.equal(parsedForce.mode, 'force')
  assert.equal(parsedForce.forceBypass, true)
  assert.equal(parsedForce.instruction, '跳到第4天，进入阶段3')

  // Lexicon exposes debug & force for normal sessions only
  assert.deepEqual([...registeredSource.lexicon({ sessionId: 's1' })], ['debug', 'force'])
  assert.equal(registeredSource.lexicon({ sessionId: 'sub-1' }), undefined)
  assert.equal(disposed, false)
})
