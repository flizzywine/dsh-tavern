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
