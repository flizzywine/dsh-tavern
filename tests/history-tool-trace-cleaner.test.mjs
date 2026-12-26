import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'

import { projectCleanHistoryToolTraces } from '../tavern-plugin/lib/domain/history-tool-trace-cleaner.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { TRANSFER_SETTINGS_KEYS } from '../tavern-plugin/lib/domain/transfer-catalog.js'
import { createForegroundOrchestrationStrategies } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'

test('cleanHistoryToolTraces 设置默认关闭，支持开关校验与备份白名单', () => {
  const initial = presentTavernSettings({}, {})
  assert.equal(initial.cleanHistoryToolTraces, false)
  assert.ok(TRANSFER_SETTINGS_KEYS.includes('cleanHistoryToolTraces'))

  const enabled = applyTavernSettingsPatch({}, { cleanHistoryToolTraces: true })
  assert.equal(presentTavernSettings(enabled, {}).cleanHistoryToolTraces, true)

  const disabled = applyTavernSettingsPatch(enabled, { cleanHistoryToolTraces: false })
  assert.equal(presentTavernSettings(disabled, {}).cleanHistoryToolTraces, false)

  assert.throws(
    () => applyTavernSettingsPatch({}, { cleanHistoryToolTraces: 'yes' }),
    /清除历史正文工具调用痕迹设置必须是布尔值/
  )
})

test('projectCleanHistoryToolTraces 无差别清除已完成历史轮次中的全部工具调用，只保留已折叠正文与当前轮次', () => {
  const messages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开门看看里面有什么。' }] },
    {
      id: 'a1-tools-with-text',
      role: 'assistant',
      source: { kind: 'model', provider: 'openai', model: 'gpt', replayState: { version: 2, blocks: [1, 2, 3, 4, 5, 6] } },
      content: [
        { type: 'tool-call', id: 'c_var', name: 'tavern_read_variables', arguments: '{"action":"list"}' },
        { type: 'tool-call', id: 'c_wb', name: 'query_lorebook', arguments: '{"action":"search","query":"古堡"}' },
        { type: 'tool-call', id: 'c_hist', name: 'tavern_recall_history', arguments: '{"query":"钥匙"}' },
        { type: 'tool-call', id: 'c_roll', name: 'tavern_roll', arguments: '{"expr":"1d20"}' },
        { type: 'tool-call', id: 'c_plugin', name: 'custom_plugin_tool', arguments: '{"foo":"bar"}' },
        { type: 'text', text: '门后传来细微的回响。' }
      ]
    },
    { id: 'r_var', role: 'tool', toolCallId: 'c_var', source: { kind: 'tool', callId: 'c_var' }, content: [{ type: 'text', text: '{"hp":10}' }] },
    { id: 'r_wb', role: 'tool', toolCallId: 'c_wb', source: { kind: 'tool', callId: 'c_wb' }, content: [{ type: 'text', text: '古堡设定' }] },
    { id: 'r_hist', role: 'tool', toolCallId: 'c_hist', source: { kind: 'tool', callId: 'c_hist' }, content: [{ type: 'text', text: '上次拿到铜钥匙' }] },
    { id: 'r_roll', role: 'tool', toolCallId: 'c_roll', source: { kind: 'tool', callId: 'c_roll' }, content: [{ type: 'text', text: '18' }] },
    { id: 'r_plugin', role: 'tool', toolCallId: 'c_plugin', source: { kind: 'tool', callId: 'c_plugin' }, content: [{ type: 'text', text: 'ok' }] },
    {
      id: 'a1-only-web',
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '先查一下资料' },
        { type: 'tool-call', id: 'c_web', name: 'web_search', arguments: '{"q":"古堡"}' }
      ]
    },
    {
      id: 'r_web',
      role: 'user',
      content: [{ type: 'tool-result', toolCallId: 'c_web', content: '搜索结果' }]
    },
    {
      id: 'a1-stale-submit',
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c_submit', name: 'submit_story', arguments: '{"content":"未折叠残片"}' }]
    },
    { id: 'r_stale_submit', role: 'tool', toolCallId: 'c_submit', content: [{ type: 'text', text: '已失败' }] },
    { id: 'a1-body', role: 'assistant', content: [{ type: 'text', text: '门轴发出低沉的吱呀声。' }] },
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检查壁炉。' }] },
    { id: 'u2-frame', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }, content: [{ type: 'text', text: '<frame/>' }] },
    {
      id: 'a2-tools',
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c_custom_now', name: 'custom_plugin_tool', arguments: '{}' }]
    },
    { id: 'r_custom_now', role: 'tool', toolCallId: 'c_custom_now', source: { kind: 'tool', callId: 'c_custom_now' }, content: [{ type: 'text', text: 'now' }] }
  ]

  const cleaned = projectCleanHistoryToolTraces(messages)
  assert.notEqual(cleaned, messages)
  assert.deepEqual(
    cleaned.map(m => m.id),
    ['u1', 'a1-tools-with-text', 'a1-body', 'u2', 'u2-frame', 'a2-tools', 'r_custom_now']
  )

  const retainedTextMsg = cleaned.find(m => m.id === 'a1-tools-with-text')
  assert.deepEqual(retainedTextMsg.content, [{ type: 'text', text: '门后传来细微的回响。' }])
  assert.equal(retainedTextMsg.source.replayState, undefined)
})

test('projectCleanHistoryToolTraces 清除所有历史 Skill 调用与 <skill_content> 注入，保留当前轮次 Skill', () => {
  const messages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] },
    { id: 'a1-sk', role: 'assistant', content: [{ type: 'tool-call', id: 'sk_1', name: 'tavern_use_skill', arguments: '{"action":"load","name":"novel-style"}' }] },
    { id: 'r_sk1', role: 'tool', toolCallId: 'sk_1', content: [{ type: 'text', text: '<skill_content name="novel-style">v1</skill_content>' }] },
    { id: 'inj_1', role: 'user', source: { kind: 'skill-invocation', name: 'novel-style' }, content: [{ type: 'text', text: '<skill_content name="novel-style">old</skill_content>' }] },
    { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '第一段正文。' }] },
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮' }] },
    { id: 'a2-sk', role: 'assistant', content: [{ type: 'tool-call', id: 'sk_2', name: 'skill', arguments: '{"name":"novel-style"}' }] },
    { id: 'r_sk2', role: 'tool', toolCallId: 'sk_2', content: [{ type: 'text', text: '<skill_content name="novel-style">v2</skill_content>' }] },
    { id: 'inj_2', role: 'user', source: { kind: 'skill-invocation', name: 'novel-style' }, content: [{ type: 'text', text: '<skill_content name="novel-style">new</skill_content>' }] }
  ]

  const cleaned = projectCleanHistoryToolTraces(messages)
  assert.deepEqual(cleaned.map(m => m.id), ['u1', 'a1', 'u2', 'a2-sk', 'r_sk2', 'inj_2'])
})

test('foregroundStrategies.projectRequest 按 cleanHistoryToolTraces 开关决定是否清除历史工具调用，且不干扰后续输入走工具调用回放', async () => {
  const makeStrategies = (cleanHistoryToolTraces, historyToolCall = false) => {
    const stagedRequests = new Map()
    const strategies = createForegroundOrchestrationStrategies({
      nativePlay: {
        stagedRequests,
        modeFor: async () => 'story',
        filterMessages: messages => messages,
        resolvePreset: async () => null,
        prepareTurn: async () => ({ frame: { frameId: 'f1', branchId: 'b1', basedOnRevision: 1, source: {} } }),
        appendFrame: ({ messages }) => ({ messages, receipt: { appended: false } }),
        recordFrame: () => {},
        visibleTools: async () => ['submit_story', 'tavern_read_variables', 'custom_tool'],
        controlledToolNames: new Set(['submit_story', 'tavern_read_variables']),
        historyToolCall: async () => historyToolCall,
        cleanHistoryToolTraces: async () => cleanHistoryToolTraces
      }
    })
    return { strategies, stagedRequests }
  }

  const baseMessages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮输入' }] },
    { id: 'a1-tool', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'custom_tool', arguments: '{}' }] },
    { id: 'r1-tool', role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '{"ok":true}' }] },
    { id: 'a1-body', role: 'assistant', content: [{ type: 'text', text: '第一轮正文。' }] },
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮输入' }] }
  ]

  // 默认关闭时保留历史工具调用
  const off = makeStrategies(false)
  await off.strategies.prepareStep({
    sessionId: 's-off',
    payload: { turn: 2, step: 1, messages: [baseMessages[4]], signal: new AbortController().signal, agent: { session: { id: 's-off' } } },
    decision: { kind: 'enter', messages: baseMessages },
    chat: { mode: 'story' },
    requestId: 'req-1'
  })
  const offProjected = off.strategies.projectRequest({ sessionId: 's-off', messages: baseMessages, provider: 'openai', model: 'gpt-4o' })
  assert.deepEqual((offProjected?.messages || baseMessages).map(m => m.id), ['u1', 'a1-tool', 'r1-tool', 'a1-body', 'u2'])

  // 开启时清除已完成历史轮次中的所有前台工具调用
  const on = makeStrategies(true)
  await on.strategies.prepareStep({
    sessionId: 's-on',
    payload: { turn: 2, step: 1, messages: [baseMessages[4]], signal: new AbortController().signal, agent: { session: { id: 's-on' } } },
    decision: { kind: 'enter', messages: baseMessages },
    chat: { mode: 'story' },
    requestId: 'req-2'
  })
  const onProjected = on.strategies.projectRequest({ sessionId: 's-on', messages: baseMessages, provider: 'openai', model: 'gpt-4o' })
  assert.ok(onProjected)
  assert.deepEqual(onProjected.messages.map(m => m.id), ['u1', 'a1-body', 'u2'])

  // 与「输入走工具调用」同时开启：先清除历史工具痕迹，再将干净的历史正文回放为 submit_story
  const both = makeStrategies(true, true)
  await both.strategies.prepareStep({
    sessionId: 's-both',
    payload: { turn: 2, step: 1, messages: [baseMessages[4]], signal: new AbortController().signal, agent: { session: { id: 's-both' } } },
    decision: { kind: 'enter', messages: baseMessages },
    chat: { mode: 'story' },
    requestId: 'req-3'
  })
  const bothProjected = both.strategies.projectRequest({ sessionId: 's-both', messages: baseMessages, provider: 'openai', model: 'gpt-4o' })
  assert.ok(bothProjected)
  const toolNames = bothProjected.messages.flatMap(m => Array.isArray(m.content) ? m.content.filter(b => b?.type === 'tool-call').map(b => b.name) : [])
  assert.ok(toolNames.length > 0 && toolNames.every(name => name === 'submit_story'))
  assert.equal(toolNames.includes('custom_tool'), false)
})

const signedRelayReply = (id, text, { api = 'openai-responses', redacted = false, extraBlocks = [] } = {}) => ({
  id,
  role: 'assistant',
  content: [
    redacted ? { type: 'reasoning', text: '', redacted: true } : { type: 'reasoning', text: id + ' 的思考' },
    ...extraBlocks,
    ...(text === null ? [] : [{ type: 'text', text }])
  ],
  source: {
    kind: 'model',
    provider: 'relay',
    model: 'claude',
    replayState: {
      response: { kind: 'pi-ai', version: 2, api, provider: 'relay', model: 'claude', stopReason: extraBlocks.length ? 'toolUse' : 'stop' },
      blocks: [
        redacted ? { type: 'reasoning', redacted: true } : { type: 'reasoning', thinkingSignature: '{"encrypted_content":"sig-' + id + '"}' },
        ...extraBlocks.map(block => ({ type: block.type })),
        ...(text === null ? [] : [{ type: 'text', textSignature: '{"id":"msg_' + id + '"}' }])
      ]
    }
  }
})

test('projectCleanHistoryToolTraces 清理前缀后，剥离其后更早轮次的签名推理并保留未改动前缀、无签名推理与当前轮思考', () => {
  const messages = [
    // 第 1 轮：无工具调用，前缀未被清理改动，签名推理应保留
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] },
    signedRelayReply('a1-before-edit', '第一轮正文'),

    // 第 2 轮：含工具调用，清理器从这里开始改写前缀
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮' }] },
    signedRelayReply('a2-tool-with-text', '工具附带过渡句', {
      extraBlocks: [{ type: 'tool-call', id: 'c2', name: 'tavern_roll', arguments: '{"expr":"1d20"}' }]
    }),
    { id: 'r2', role: 'tool', toolCallId: 'c2', source: { kind: 'tool', callId: 'c2' }, content: [{ type: 'text', text: '17' }] },
    signedRelayReply('a2-body', '第二轮正文'),

    // 第 3 轮：无工具调用，但前缀已在第 2 轮被改动，其签名推理和 redacted 推理必须一并剥离
    { id: 'u3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第三轮' }] },
    signedRelayReply('a3-only-signed-reasoning', null),
    signedRelayReply('a3-redacted-body', '第三轮正文', { redacted: true }),
    {
      id: 'a3-unsigned-deepseek',
      role: 'assistant',
      source: { kind: 'model', provider: 'deepseek', model: 'deepseek-reasoner' },
      content: [{ type: 'reasoning', text: '无签名思考' }, { type: 'text', text: '无签名正文' }]
    },

    // 当前轮（第 4 轮）：工具循环中的签名推理必须原样保留
    { id: 'u4', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第四轮' }] },
    signedRelayReply('a4-current-tool', null, {
      extraBlocks: [{ type: 'tool-call', id: 'c4', name: 'tavern_roll', arguments: '{"expr":"1d20"}' }]
    }),
    { id: 'r4', role: 'tool', toolCallId: 'c4', source: { kind: 'tool', callId: 'c4' }, content: [{ type: 'text', text: '12' }] }
  ]

  const cleaned = projectCleanHistoryToolTraces(messages)
  assert.deepEqual(
    cleaned.map(m => m.id),
    ['u1', 'a1-before-edit', 'u2', 'a2-tool-with-text', 'a2-body', 'u3', 'a3-redacted-body', 'a3-unsigned-deepseek', 'u4', 'a4-current-tool', 'r4']
  )

  // 前缀未受影响的第 1 轮回复保留原签名推理
  assert.equal(cleaned.find(m => m.id === 'a1-before-edit'), messages[1])

  // 直接被剥离工具调用且带签名思考的消息：同时去掉签名思考与 replayState
  const touched = cleaned.find(m => m.id === 'a2-tool-with-text')
  assert.deepEqual(touched.content, [{ type: 'text', text: '工具附带过渡句' }])
  assert.equal(touched.source.replayState, undefined)

  // 位于清理位置之后的历史正文回复：去掉签名思考与 replayState，避免 Claude 报 400
  const a2Body = cleaned.find(m => m.id === 'a2-body')
  assert.deepEqual(a2Body.content, [{ type: 'text', text: '第二轮正文' }])
  assert.equal(a2Body.source.replayState, undefined)

  const a3Redacted = cleaned.find(m => m.id === 'a3-redacted-body')
  assert.deepEqual(a3Redacted.content, [{ type: 'text', text: '第三轮正文' }])
  assert.equal(a3Redacted.source.replayState, undefined)

  // 无签名推理（如 DeepSeek）不受影响
  assert.equal(cleaned.find(m => m.id === 'a3-unsigned-deepseek'), messages[9])

  // 当前轮工具循环中的签名推理原样保留
  assert.equal(cleaned.find(m => m.id === 'a4-current-tool'), messages[11])
})

test('foregroundStrategies.projectRequest 在 openai-responses 中转 Claude 开启历史清理时提前剥离失效签名思考，不遗留给 400 兜底', async () => {
  const stagedRequests = new Map()
  const strategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      stagedRequests,
      modeFor: async () => 'story',
      filterMessages: messages => messages,
      resolvePreset: async () => null,
      prepareTurn: async () => ({ frame: { frameId: 'f2', branchId: 'b1', basedOnRevision: 1, source: {} } }),
      appendFrame: ({ messages }) => ({ messages, receipt: { appended: false } }),
      recordFrame: () => {},
      visibleTools: async () => ['tavern_roll'],
      controlledToolNames: new Set(['tavern_roll']),
      cleanHistoryToolTraces: async () => true
    }
  })

  const messages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检定一下' }] },
    signedRelayReply('a1-tool', null, {
      extraBlocks: [{ type: 'tool-call', id: 'c1', name: 'tavern_roll', arguments: '{"expr":"1d20"}' }]
    }),
    { id: 'r1', role: 'tool', toolCallId: 'c1', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: '19' }] },
    signedRelayReply('a1-body', '你稳稳接住了长剑。'),
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续追击' }] },
    signedRelayReply('a2-tool', null, {
      extraBlocks: [{ type: 'tool-call', id: 'c2', name: 'tavern_roll', arguments: '{"expr":"1d20"}' }]
    }),
    { id: 'r2', role: 'tool', toolCallId: 'c2', source: { kind: 'tool', callId: 'c2' }, content: [{ type: 'text', text: '14' }] }
  ]

  await strategies.prepareStep({
    sessionId: 's-claude-relay',
    payload: { turn: 2, step: 1, messages: [messages[4]], signal: new AbortController().signal, agent: { session: { id: 's-claude-relay' } } },
    decision: { kind: 'enter', messages },
    chat: { mode: 'story' },
    requestId: 'req-claude-1'
  })

  const projected = strategies.projectRequest({ sessionId: 's-claude-relay', messages, provider: 'relay', model: 'claude' })
  assert.ok(projected)
  assert.deepEqual(projected.messages.map(m => m.id), ['u1', 'a1-body', 'u2', 'a2-tool', 'r2'])
  assert.deepEqual(projected.messages[1].content, [{ type: 'text', text: '你稳稳接住了长剑。' }])
  assert.equal(projected.messages[1].source.replayState, undefined)
  assert.equal(projected.messages[3], messages[5], '当前轮工具循环的签名思考必须保留')
})

test('设置页开启 cleanHistoryToolTraces 时弹出确认警告，取消不保存，关闭直接保存', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/modules/global-settings.js', import.meta.url), 'utf8')
  const confirmCalls = []
  let confirmResult = false
  const rpcCalls = []
  let currentSettings = { cleanHistoryToolTraces: false }
  const stateSlots = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) {
      const idx = cursor++
      if (!(idx in stateSlots)) stateSlots[idx] = typeof initial === 'function' ? initial() : initial
      return [stateSlots[idx], next => { stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next }]
    },
    useEffect() {},
    useSyncExternalStore: (_, get) => get()
  }
  const Switch = () => null
  const TavernSettingRow = () => null
  const HelpTip = () => null
  const ctx = vm.createContext({
    tavernModernUi: { settings: { GlobalSettings: () => null } },
    inlineNumberProblem: () => '',
    useTavernConfirm: () => async (message, options) => {
      confirmCalls.push({ message, options })
      return confirmResult
    },
    InlineRow: () => null,
    window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    CustomEvent: function (name, detail) { return { name, detail } },
    galStageHold: () => () => {},
    galStageAvailable: { subscribe: () => () => {}, get: () => false },
    packUi: { StageSection: () => null }
  })
  vm.runInContext(source, ctx)
  const mod = ctx.createGlobalSettingsModule({
    React,
    rpc: async (method, args) => {
      rpcCalls.push({ method, args })
      if (method === 'updateTavernSettings') {
        currentSettings = { ...currentSettings, ...args.patch }
        return { settings: currentSettings }
      }
      return { settings: currentSettings }
    },
    notifySettingsChanged() {},
    TavernDefaultModelSetting: () => null,
    TavernModelSlotGroups: () => null,
    PromptTemplateSettingsEntry: () => null,
    ContextCompactionSettings: () => null,
    HeaderItemsSettings: () => null,
    TavernUserPluginsSettings: () => null,
    DebugSetting: () => null,
    SpineRuntimeEntry: () => null,
    ForkModManagerEntry: () => null,
    TavernSettingRow,
    InlineField: () => null,
    Switch,
    HelpTip
  })

  // 预设已加载完成的组件状态
  stateSlots[0] = { loading: false, busy: false, notice: '', settings: currentSettings, modelCatalog: [], modModelSlots: [], error: '' }
  const renderSection = () => {
    cursor = 0
    const { Controller } = mod.TavernSettingsSection({}).props
    return Controller({ renderSlot: () => null, modern: { Row: TavernSettingRow, Switch, Field: () => null } })
  }
  const findNode = (node, pred) => {
    if (!node || typeof node !== 'object') return null
    if (pred(node)) return node
    for (const child of Array.isArray(node.children) ? node.children : []) {
      const hit = findNode(child, pred)
      if (hit) return hit
    }
    return null
  }

  const tree = renderSection()
  const row = findNode(tree, n => n.type === TavernSettingRow && n.props.title === '清除历史正文工具调用痕迹')
  assert.ok(row, '设置行存在')
  assert.match(row.props.help, /Claude.*思考/)
  const swNode = findNode(row, n => n.type === Switch)
  assert.ok(swNode, '开关控件存在')

  // 点击开启但取消弹窗：不调用保存 RPC
  confirmResult = false
  await swNode.props.onChange(true)
  assert.equal(confirmCalls.length, 1)
  assert.match(confirmCalls[0].message, /Claude/)
  assert.equal(rpcCalls.length, 0)

  // 点击开启并确认：保存为 true
  confirmResult = true
  await swNode.props.onChange(true)
  assert.equal(confirmCalls.length, 2)
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls)), [{ method: 'updateTavernSettings', args: { patch: { cleanHistoryToolTraces: true } } }])

  // 点击关闭：不再弹确认框，直接保存为 false
  await swNode.props.onChange(false)
  assert.equal(confirmCalls.length, 2)
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))), { method: 'updateTavernSettings', args: { patch: { cleanHistoryToolTraces: false } } })
})
