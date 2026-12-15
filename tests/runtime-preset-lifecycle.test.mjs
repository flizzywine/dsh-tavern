import assert from 'node:assert/strict'
import test from 'node:test'

import { projectRuntimePresetRequest } from '../tavern-plugin/lib/domain/runtime-preset-lifecycle.js'
import { isTurnInput, requestIdOf } from '../tavern-plugin/lib/domain/session-turn-input.js'

for (const phase of ['front', 'back']) test(`V3 native system remains system with ${phase} preset`, () => {
  const nativeSystem = { id: 'native-system', role: 'system', content: [{ type: 'text', text: '固定人物背景' }], source: { kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt' } }
  const request = { messages: [
    { role: 'user', content: [{ type: 'text', text: '开场种子' }] },
    { role: 'assistant', content: [{ type: 'text', text: '开场白' }] },
    nativeSystem,
    { role: 'user', content: [{ type: 'text', text: '继续' }] }
  ] }
  const before = structuredClone(request)
  const projected = projectRuntimePresetRequest(request, { [phase]: { entries: [{ role: 'system', content: '预设要求' }] } })
  assert.equal(projected.messages[0].role, 'system')
  assert.ok(projected.messages[0].content.some(b => b.text.includes('固定人物背景')))
  assert.equal(projected.messages.filter(m => JSON.stringify(m.content).includes('固定人物背景')).length, 1)
  assert.equal(projected.messages.filter(m => m.role === 'system').length, 1)
  assert.deepEqual(request, before)
  assert.equal(projectRuntimePresetRequest(request, null), request)
})

for (const native of [false, true]) test(`附加指令在外部预设之前且只保留一份（${native ? 'V3 消息' : '顶层 system'}）`, () => {
  const instruction = '用户附加指令\n第二行'
  const system = instruction + '\n\n内置系统上下文'
  const nativeSystem = { role: 'system', content: [{ type: 'text', text: system }], source: {
    kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt', sections: [
      { name: 'tavern:system-append', text: instruction }, { name: 'persona', text: '内置系统上下文' }
    ]
  } }
  const request = { ...(native ? {} : { system }), messages: [
    ...(native ? [nativeSystem] : []), { role: 'user', content: [{ type: 'text', text: '本轮输入' }] }
  ] }
  const before = structuredClone(request)
  const snapshot = { front: { entries: [{ role: 'system', content: '外部预设前段' }] }, back: { entries: [{ role: 'system', content: '外部预设后段' }] } }
  const result = projectRuntimePresetRequest(request, snapshot, { systemAppend: instruction })
  assert.deepEqual(result.messages.map(m => [m.role, m.content[0].text]), [
    ['system', instruction + '\n\n外部预设前段\n\n内置系统上下文'], ['user', '本轮输入\n\n外部预设后段']
  ])
  assert.equal(result.messages[0].source.sections[0].name, 'tavern:system-append')
  assert.equal(result.messages[0].source.sections.filter(s => s.name === 'tavern:system-append').length, 1)
  assert.deepEqual(request, before)
  assert.equal(projectRuntimePresetRequest(request, null, { systemAppend: instruction }), request)
})

test('DSH 0.2.3 indexed system-prompt: lifts multi-block system-append with remapped contentIndex and leaves incremental updates in history order', () => {
  const instruction = '用户附加指令\n第二行'
  const indexedHead = {
    role: 'system',
    content: [
      { type: 'text', text: instruction },
      { type: 'text', text: '人物卡主体背景' },
      { type: 'text', text: '常驻世界书条目' },
    ],
    source: {
      kind: 'system-prompt',
      reset: true,
      sections: [
        { name: 'tavern:system-append', order: 10, state: 'active', contentIndex: 0 },
        { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 1 },
        { name: 'tavern:constant-worldbook', order: 30, state: 'active', contentIndex: 2 },
      ],
    },
  }
  const incrementalUpdate = {
    role: 'system',
    content: [
      { type: 'text', text: 'The following replaces the earlier instructions from tavern:constant-worldbook.' },
      { type: 'text', text: '更新后的常驻世界书' },
    ],
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:constant-worldbook', order: 30, state: 'active', noticeIndex: [0], contentIndex: 1 },
      ],
    },
  }
  const snapshot = {
    front: { entries: [{ role: 'system', content: '外部预设前段' }] },
    back: { entries: [{ role: 'system', content: '外部预设后段' }] },
  }
  const request = {
    messages: [
      indexedHead,
      { role: 'user', content: [{ type: 'text', text: '第一轮输入' }] },
      { role: 'assistant', content: [{ type: 'text', text: '第一轮回复' }] },
      incrementalUpdate,
      { role: 'user', content: [{ type: 'text', text: '第二轮输入' }] },
    ],
  }
  const result = projectRuntimePresetRequest(request, snapshot, { systemAppend: instruction })
  assert.equal(result.messages[0].role, 'system')
  assert.deepEqual(result.messages[0].content.map(b => b.text), [
    '用户附加指令\n第二行\n\n外部预设前段',
    '人物卡主体背景',
    '常驻世界书条目',
  ])
  assert.equal(result.messages[0].source.sections[0].name, 'tavern:system-append')
  assert.equal(result.messages[0].source.sections[1].name, 'tavern:runtime-preset-front')
  assert.deepEqual(result.messages[0].source.sections.slice(2), [
    { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 1 },
    { name: 'tavern:constant-worldbook', order: 30, state: 'active', contentIndex: 2 },
  ])
  // Incremental system/message stays chronologically between turn 1 reply and turn 2 input (as user role), never hoisted to head.
  assert.deepEqual(result.messages.slice(1).map(m => [m.role, m.content.map(b => b.text)]), [
    ['user', ['第一轮输入']],
    ['assistant', ['第一轮回复']],
    [
      'user',
      [
        'The following replaces the earlier instructions from tavern:constant-worldbook.',
        '更新后的常驻世界书',
        '第二轮输入\n\n外部预设后段',
      ],
    ],
  ])
})

test('DSH 0.2.3 Turn 2+ incremental system/message squashed with player user input under back preset preserves isTurnInput and rpcId', () => {
  const indexedHead = {
    role: 'system',
    content: [{ type: 'text', text: '人物卡主体背景' }],
    source: {
      kind: 'system-prompt',
      sections: [{ name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 }],
    },
  }
  const incrementalUpdate = {
    role: 'system',
    content: [{ type: 'text', text: '更新后的常驻世界书' }],
    source: {
      kind: 'system-prompt',
      sections: [{ name: 'tavern:constant-worldbook', order: 30, state: 'active', contentIndex: 0 }],
    },
  }
  const playerInput = {
    role: 'user',
    content: [{ type: 'text', text: '第二轮输入' }],
    source: { kind: 'user', rpcId: 'req-turn-2' },
  }
  const request = {
    messages: [
      indexedHead,
      { role: 'user', content: [{ type: 'text', text: '第一轮输入' }], source: { kind: 'user', rpcId: 'req-turn-1' } },
      { role: 'assistant', content: [{ type: 'text', text: '第一轮回复' }], source: { kind: 'model' } },
      incrementalUpdate,
      playerInput,
    ],
  }
  const result = projectRuntimePresetRequest(request, {
    back: { entries: [{ role: 'system', content: '外部预设后段' }] },
  })
  const squashedTurnInput = result.messages.at(-1)
  assert.equal(squashedTurnInput.role, 'user')
  assert.equal(isTurnInput(squashedTurnInput), true)
  assert.equal(requestIdOf(squashedTurnInput), 'req-turn-2')
  assert.deepEqual(squashedTurnInput.content.map(b => b.text), [
    '更新后的常驻世界书',
    '第二轮输入\n\n外部预设后段',
  ])
  assert.deepEqual(squashedTurnInput.source.sections, [
    { name: 'tavern:constant-worldbook', order: 30, state: 'active', contentIndex: 0 },
    { name: 'tavern:runtime-preset-back', text: '外部预设后段' },
  ])
})

test('无 back 预设且无边界消息时，仍归一化非首部 system role 避免严格接口报错', () => {
  const cleanRequest = {
    messages: [
      { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
      { role: 'user', content: [{ type: 'text', text: '玩家输入' }] },
    ],
  }
  assert.equal(projectRuntimePresetRequest(cleanRequest, null), cleanRequest, '无非首部 system 时保持零拷贝早退')

  const withMidSystem = {
    messages: [
      { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
      { role: 'user', content: [{ type: 'text', text: '第一轮输入' }] },
      { role: 'assistant', content: [{ type: 'text', text: '第一轮回复' }] },
      { role: 'system', content: [{ type: 'text', text: '增量系统更新' }] },
      { role: 'user', content: [{ type: 'text', text: '第二轮输入' }] },
    ],
  }
  const normalized = projectRuntimePresetRequest(withMidSystem, null)
  assert.equal(normalized.messages[0].role, 'system')
  assert.ok(normalized.messages.slice(1).every(m => m.role !== 'system'), '非首部 system 必须归一化为 user')
})
