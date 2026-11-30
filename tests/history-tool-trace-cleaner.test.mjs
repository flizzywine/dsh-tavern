import test from 'node:test'
import assert from 'node:assert/strict'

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

test('projectCleanHistoryToolTraces 清理已完成历史轮次的 4 类前台工具调用，保留当前轮次、非目标工具与合成历史', () => {
  const messages = [
    {
      id: 'h1',
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'tvh_abc123', name: 'tavern_recall_history', arguments: '{"content":"旧剧情"}' }]
    },
    {
      id: 'h1:receipt',
      role: 'tool',
      toolCallId: 'tvh_abc123',
      source: { kind: 'tool', callId: 'tvh_abc123' },
      content: [{ type: 'text', text: '已收到。' }]
    },
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开门看看里面有什么。' }] },
    {
      id: 'a1-tools',
      role: 'assistant',
      source: { kind: 'model', provider: 'openai', model: 'gpt', replayState: { version: 2, blocks: [1, 2, 3, 4] } },
      content: [
        { type: 'tool-call', id: 'c_var', name: 'tavern_read_variables', arguments: '{"action":"list"}' },
        { type: 'tool-call', id: 'c_wb', name: 'query_lorebook', arguments: '{"action":"search","query":"古堡"}' },
        { type: 'tool-call', id: 'c_hist', name: 'tavern_recall_history', arguments: '{"query":"钥匙"}' },
        { type: 'tool-call', id: 'c_roll', name: 'tavern_roll', arguments: '{"expr":"1d20"}' }
      ]
    },
    { id: 'r_var', role: 'tool', toolCallId: 'c_var', source: { kind: 'tool', callId: 'c_var' }, content: [{ type: 'text', text: '{"hp":10}' }] },
    { id: 'r_wb', role: 'tool', toolCallId: 'c_wb', source: { kind: 'tool', callId: 'c_wb' }, content: [{ type: 'text', text: '古堡设定' }] },
    { id: 'r_hist', role: 'tool', toolCallId: 'c_hist', source: { kind: 'tool', callId: 'c_hist' }, content: [{ type: 'text', text: '上次拿到铜钥匙' }] },
    { id: 'r_roll', role: 'tool', toolCallId: 'c_roll', source: { kind: 'tool', callId: 'c_roll' }, content: [{ type: 'text', text: '18' }] },
    {
      id: 'a1-only-wb',
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '先查一下世界书' },
        { type: 'tool-call', id: 'c_wb_legacy', name: 'worldbook_grep', arguments: '{"q":"大厅"}' }
      ]
    },
    {
      id: 'r_wb_legacy',
      role: 'user',
      content: [{ type: 'tool-result', toolCallId: 'c_wb_legacy', content: '大厅设定' }]
    },
    {
      id: 'a1-submit',
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c_submit', name: 'submit_story', arguments: '{"content":"门轴发出低沉的吱呀声。"}' }]
    },
    { id: 'r_submit', role: 'tool', toolCallId: 'c_submit', content: [{ type: 'text', text: '已提交。' }] },
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检查壁炉。' }] },
    { id: 'u2-frame', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }, content: [{ type: 'text', text: '<frame/>' }] },
    {
      id: 'a2-tools',
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c_var_now', name: 'tavern_read_variables', arguments: '{"action":"list"}' }]
    },
    { id: 'r_var_now', role: 'tool', toolCallId: 'c_var_now', source: { kind: 'tool', callId: 'c_var_now' }, content: [{ type: 'text', text: '{"hp":9}' }] }
  ]

  const cleaned = projectCleanHistoryToolTraces(messages)
  assert.notEqual(cleaned, messages)
  assert.deepEqual(
    cleaned.map(m => m.id),
    ['h1', 'h1:receipt', 'u1', 'a1-tools', 'r_roll', 'a1-submit', 'r_submit', 'u2', 'u2-frame', 'a2-tools', 'r_var_now']
  )

  const retainedToolsMsg = cleaned.find(m => m.id === 'a1-tools')
  assert.deepEqual(retainedToolsMsg.content.map(b => b.id), ['c_roll'])
  assert.equal(retainedToolsMsg.source.replayState, undefined)
})

test('projectCleanHistoryToolTraces 保留每个 Skill 全会话最近一次加载（含 tavern_use_skill 与旧名）', () => {
  const messages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] },
    { id: 'a1-sk', role: 'assistant', content: [{ type: 'tool-call', id: 'sk_1', name: 'tavern_use_skill', arguments: '{"action":"load","name":"novel-style"}' }] },
    { id: 'r_sk1', role: 'tool', toolCallId: 'sk_1', content: [{ type: 'text', text: '<skill_content name="novel-style">v1</skill_content>' }] },
    { id: 'inj_1', role: 'user', source: { kind: 'skill-invocation', name: 'novel-style' }, content: [{ type: 'text', text: '<skill_content name="novel-style">old</skill_content>' }] },
    { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '第一段正文。' }] },
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮' }] },
    { id: 'a2-sk', role: 'assistant', content: [{ type: 'tool-call', id: 'sk_2', name: 'skill', arguments: '{"name":"novel-style"}' }] },
    { id: 'r_sk2', role: 'tool', toolCallId: 'sk_2', content: [{ type: 'text', text: '<skill_content name="novel-style">v2</skill_content>' }] },
    { id: 'inj_2', role: 'user', source: { kind: 'skill-invocation', name: 'novel-style' }, content: [{ type: 'text', text: '<skill_content name="novel-style">new</skill_content>' }] },
    { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '第二段正文。' }] },
    { id: 'u3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第三轮' }] }
  ]

  const cleaned = projectCleanHistoryToolTraces(messages)
  assert.deepEqual(cleaned.map(m => m.id), ['u1', 'a1', 'u2', 'a2-sk', 'r_sk2', 'inj_2', 'a2', 'u3'])
})

test('foregroundStrategies.projectRequest 按 cleanHistoryToolTraces 开关决定是否清除历史工具调用', async () => {
  const makeStrategies = cleanHistoryToolTraces => {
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
        visibleTools: async () => ['tavern_read_variables', 'query_lorebook'],
        controlledToolNames: new Set(['tavern_read_variables', 'query_lorebook']),
        cleanHistoryToolTraces: async () => cleanHistoryToolTraces
      }
    })
    return { strategies, stagedRequests }
  }

  const baseMessages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮输入' }] },
    { id: 'a1-tool', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'tavern_read_variables', arguments: '{}' }] },
    { id: 'r1-tool', role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '{"hp":10}' }] },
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

  // 开启时清除已完成历史轮次中的前台工具调用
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
})
