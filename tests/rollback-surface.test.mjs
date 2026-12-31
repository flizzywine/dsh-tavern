import assert from 'node:assert/strict'
import test from 'node:test'

import { rollbackAvailability, pendingFailedSurfaceTurns, abortedRegenerationTurns, locateRollbackSurface, planFailedTurnSurface, regenerationAttemptTurns, replayableFailedTurn, failedTurnReplayAvailability } from '../tavern-plugin/lib/domain/rollback-surface.js'

function modelSource() {
  return { kind: 'model', provider: 'test', model: 'test-model' }
}

test('重生成失败清理墓碑不冒充最后用户输入，仍可回退原轮次', () => {
  const events = []
  events[15] = {
    seq: 15,
    type: 'user/message',
    data: { role: 'user', content: [{ type: 'text', text: '本轮输入' }], source: { kind: 'user' } },
    surfaceOp: 'append'
  }
  events[555] = {
    seq: 555,
    type: 'assistant/message',
    data: { turn: 2, step: 1, message: { role: 'assistant', source: modelSource() } },
    surfaceOp: 'append'
  }
  events[753] = {
    seq: 753,
    type: 'user/message',
    data: { role: 'user', content: [], source: { kind: 'plugin', plugin: 'dsh-tavern-regeneration-abort' } },
    surfaceOp: { op: 'replace', start: 562, end: 750 },
    sourceEventSeqs: [562, 563, 750]
  }

  events[16] = { seq: 16, type: 'user/message', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '补充背景' }] }, surfaceOp: 'append' }
  const located = locateRollbackSurface({ events, nodes: [15, 16, 555, 753] })

  assert.equal(located.userSeq, 15)
  assert.equal(located.assistantSeq, 555)
  assert.equal(located.turn, 2)
  assert.deepEqual(located.shadowedSeqs, [15, 16, 555, 753])
})

test('失败重生成的模型轮次可从尝试区间和持久清理墓碑重建', () => {
  const events = []
  events[20] = { seq: 20, type: 'user/message', data: { source: { kind: 'plugin', plugin: 'dsh-tavern-regen' } } }
  events[21] = {
    seq: 21,
    type: 'assistant/message',
    data: { turn: 3, message: { source: modelSource(), content: [{ type: 'text', text: '临时正文' }] } }
  }
  events[22] = {
    seq: 22,
    type: 'user/message',
    data: { source: { kind: 'plugin', plugin: 'dsh-tavern-regeneration-abort' }, content: [] },
    surfaceOp: { op: 'replace', start: 20, end: 21 },
    sourceEventSeqs: [20, 21]
  }

  assert.deepEqual(regenerationAttemptTurns({ events, eventStart: 20 }), [3])
  assert.deepEqual(abortedRegenerationTurns({ events }), [3])
})

function failedThenRolledBack() {
  return [
    { seq: 0, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '保留输入' }] } },
    { seq: 1, type: 'assistant/message', data: { turn: 171, message: { source: modelSource(), content: [{ type: 'text', text: '保留正文' }] } } },
    { seq: 2, type: 'turn/start', data: { turn: 207 } },
    { seq: 3, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '失败输入' }] } },
    { seq: 4, type: 'turn/end', data: { turn: 207, reason: { kind: 'error' } } },
    { seq: 5, type: 'user/message', data: { source: { kind: 'plugin', plugin: 'dsh-tavern-failed-turn-cleanup' }, content: [] }, surfaceOp: { op: 'replace', start: 3, end: 3 }, sourceEventSeqs: [3] },
    { seq: 6, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '新输入' }] } },
    { seq: 7, type: 'assistant/message', data: { turn: 208, message: { source: modelSource(), content: [{ type: 'text', text: '新正文' }] } } },
    { seq: 8, type: 'assistant/message', data: { turn: 208, message: { source: modelSource(), content: [] } }, surfaceOp: { op: 'replace', start: 6, end: 7 }, sourceEventSeqs: [6, 7] },
    { seq: 9, type: 'user/message', data: { source: { kind: 'plugin', plugin: 'dsh-tavern', form: 'snapshot' }, content: [] } }
  ]
}

test('失败轮次之后的新正文被回退，仍能发现并清理被空标记挡住的失败轮次', () => {
  const events = failedThenRolledBack()
  assert.deepEqual(pendingFailedSurfaceTurns({ events, nodes: [0, 1, 5, 8, 9] }), [207])
  assert.deepEqual(pendingFailedSurfaceTurns({ events, nodes: [0, 1, 5, 8, 9], suppressed: [207] }), [])
  assert.deepEqual(pendingFailedSurfaceTurns({ events, nodes: [0, 1, 5, 6, 7] }), [], '有未回退的新正文时不清理更早失败轮次')
})

test('回退可用性要求聊天与原生轮次配对，允许重生成映射，不接受孤立输入', () => {
  const chat = { messages: [{ role: 'user' }, { role: 'assistant', turn: 2 }] }
  const events = [
    { seq: 0, type: 'user/message', data: { role: 'user' } },
    { seq: 1, type: 'assistant/message', data: { turn: 2, message: { source: modelSource() } } }
  ]
  assert.equal(rollbackAvailability(chat, { events, nodes: [0, 1] }).canRollback, true)
  assert.equal(rollbackAvailability(chat, { events, nodes: [0] }).canRollback, false)
  assert.equal(rollbackAvailability(chat, { events, nodes: [] }).canRollback, false)
  events[1].data.turn = 3
  assert.equal(rollbackAvailability(chat, { events, nodes: [0, 1] }).canRollback, false)
  chat.regeneratedDshTurns = { 2: 3 }
  assert.equal(rollbackAvailability(chat, { events, nodes: [0, 1] }).canRollback, true)
})

test('只接受被回退空节点覆盖并有对应快照的已保存轮次', () => {
  const input = { seq: 0, type: 'user/message', data: { source: { kind: 'user' } }, surfaceOp: 'append' }
  const reply = { seq: 1, type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '正文' }], source: modelSource() } } }
  const replacement = { seq: 2, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 1 }, sourceEventSeqs: [0, 1] }
  const shadow = { ...replacement, type: 'assistant/message', data: { turn: 3, message: { content: [], source: modelSource() } } }
  const summary = { ...replacement, type: 'user/message', data: { source: { kind: 'compact-checkpoint' } } }
  const newer = { ...input, seq: 3, surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 } }
  const chat = { messages: [{ role: 'user' }, { role: 'assistant', turn: 2, nativeAnchor: { turn: 2, input: 0, reply: 1 } }],
    timeline: { checkpoints: [{ turn: 2 }] } }
  const select = (event, tail = []) => rollbackAvailability(chat, { events: [input, reply, event, ...tail], nodes: [2, ...tail.map(row => row.seq)] })
  assert.deepEqual(select(shadow).target, { turn: 2, alreadyShadowed: true })
  assert.equal(select(summary).canRollback, false)
  assert.equal(select(shadow, [newer]).canRollback, false)
  chat.timeline.checkpoints[0].turn = 3
  assert.equal(select(shadow).canRollback, false)
})

test('失败尾部重放认领用户输入与历史重放输入，且只认领真正拥有尾部的回合', () => {
  const replayInput = { kind: 'plugin', plugin: 'dsh-tavern-replay' }
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 2 } },
    { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '第一次' }], source: { kind: 'user' } } },
    { seq: 2, type: 'turn/end', data: { turn: 2, reason: { kind: 'error' } } },
    { seq: 3, type: 'turn/start', data: { turn: 3 } },
    { seq: 4, type: 'user/message', data: { content: [{ type: 'text', text: '第二次' }], source: replayInput } },
    { seq: 5, type: 'turn/end', data: { turn: 3, reason: { kind: 'aborted' } } }
  ]
  assert.equal(replayableFailedTurn({ events }).userText, '第二次')
  // 只把失败回合之后的用户消息算作输入，之前的输入不参与重放。
  assert.equal(replayableFailedTurn({ events: events.map(event => event.seq === 4 ? { ...event, data: { ...event.data, source: { kind: 'user' } } } : event) }).userText, '第二次')
  // 尾部已完成、或失败之后又有新回合开始，都不再有可重放的失败尾部。
  assert.equal(replayableFailedTurn({ events: events.map(event => event.seq === 5 ? { ...event, data: { turn: 3, reason: { kind: 'completed' } } } : event) }), null)
  assert.equal(replayableFailedTurn({ events: [...events, { seq: 6, type: 'turn/start', data: { turn: 4 } }, { seq: 7, type: 'user/message', data: { content: [{ type: 'text', text: '第三次' }], source: { kind: 'user' } } }] }), null)
})

test('无错误对象和请求号时，末尾持久玩家输入仍优先于更早的原生失败回合', () => {
  const chat = {
    mode: 'story',
    foregroundError: null,
    messages: [
      { role: 'user', text: '倒数第二个输入' },
      { role: 'assistant', turn: 2, text: '上一轮正文' },
      { role: 'user', text: '最新输入', sourceText: '最新输入', native: true }
    ]
  }
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 3 } },
    { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '倒数第二个输入' }], source: { kind: 'user', rpcId: 'rpc-previous' } } },
    { seq: 2, type: 'turn/end', data: { turn: 3, reason: { kind: 'error' } } }
  ]
  const result = failedTurnReplayAvailability({ chat, events, nodes: [] })
  assert.equal(result.target.userText, '最新输入')
  assert.equal(typeof result.target.source.rpcId, 'string')
  assert.ok(result.target.source.rpcId.length > 0)
  assert.equal(result.target.persisted, true)
  assert.equal(result.target.messageIndex, 2)
})

test('投影/修复写下的正文来源牵到更早消息时，回退仍按本轮收走而不是报归属不一致', () => {
  const model = modelSource()
  const events = [
    { seq: 10, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '第一轮输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    { seq: 11, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '第一轮正文' }], source: model } }, surfaceOp: 'append' },
    { seq: 20, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '第二轮输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    { seq: 21, type: 'user/message', data: { role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-surface-restore' } }, surfaceOp: 'append' },
    // 投影写回的正文：位置在本轮，来源却引用上一轮的消息。
    { seq: 22, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '第二轮正文' }], source: model } },
      surfaceOp: { op: 'replace', start: 21, end: 21 }, sourceEventSeqs: [21, 11] },
    { seq: 23, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '本轮提示词' }], source: { kind: 'plugin', plugin: 'dsh-tavern', form: 'foreground-frame' } }, surfaceOp: 'append' }
  ]

  const located = locateRollbackSurface({ events, nodes: [10, 11, 20, 21, 22, 23] })

  assert.equal(located.userSeq, 20)
  assert.equal(located.assistantSeq, 22)
  assert.equal(located.turn, 2)
  assert.deepEqual(located.shadowedSeqs, [20, 21, 22, 23])
})

test('失败回合的节点归属算不清时按尾部整段清除，不再拒绝清理', () => {
  const model = modelSource()
  const events = [
    { seq: 1, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '上一轮输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    { seq: 2, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '上一轮正文' }], source: model } }, surfaceOp: 'append' },
    { seq: 3, type: 'turn/start', data: { turn: 2 } },
    { seq: 4, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '失败的输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    // 修复写下的半截正文，来源引用上一轮：归属既非本轮也证明不了属于别处。
    { seq: 5, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '半截' }], source: model } },
      surfaceOp: { op: 'replace', start: 6, end: 6 }, sourceEventSeqs: [6, 2] },
    { seq: 6, type: 'user/message', data: { role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-surface-restore' } }, surfaceOp: 'append' },
    { seq: 7, type: 'turn/end', data: { turn: 2, reason: { kind: 'error' } } }
  ]

  const plan = planFailedTurnSurface({ events, nodes: [1, 2, 4, 5, 6], turn: 2 })

  assert.deepEqual(plan.shadowedSeqs, [4, 5, 6])
  assert.equal(plan.start, 4)
  assert.equal(plan.end, 6)
})

test('native-repair 写回的正文带着别的剧情轮号时，撤回最后一条输入不再被归属检查挡住', () => {
  const model = modelSource()
  const events = [
    { seq: 10, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '上一轮输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    { seq: 11, type: 'assistant/message', data: { turn: 6, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '上一轮正文' }], source: model } }, surfaceOp: 'append' },
    { seq: 20, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '要撤回的输入' }], source: { kind: 'user' } }, surfaceOp: 'append' },
    // 修复写回的正文：位置在本轮，剧情轮号却是第 9 轮。
    { seq: 21, type: 'assistant/message', data: { turn: 7, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '修复写回的正文' }], source: { kind: 'model', provider: 'dsh-tavern', model: 'native-repair', tavernStoryTurn: 9 } } },
      surfaceOp: { op: 'replace', start: 22, end: 22 }, sourceEventSeqs: [22, 11] },
    { seq: 22, type: 'user/message', data: { role: 'user', content: [], source: { kind: 'plugin:dsh-tavern-surface-restore' } }, surfaceOp: 'append' },
    { seq: 23, type: 'assistant/message', data: { turn: 7, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '本轮正文' }], source: model } }, surfaceOp: 'append' }
  ]

  const located = locateRollbackSurface({ events, nodes: [10, 11, 20, 21, 22, 23] })

  assert.equal(located.userSeq, 20)
  assert.deepEqual(located.shadowedSeqs, [20, 21, 22, 23])
})

test('an upgraded appended repair body maps its story turn to the administrative turn it now lives in', async () => {
  const { projectedReplyTurns } = await import('../tavern-plugin/lib/domain/rollback-surface.js')
  const events = [
    { seq: 1, type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, message: { source: { tavernStoryTurn: 1 } } } },
    { seq: 2, type: 'assistant/message', surfaceOp: 'append', data: { turn: 3, message: { source: { provider: 'dsh-tavern', model: 'native-repair', tavernStoryTurn: 2 } } } },
  ]
  const turns = projectedReplyTurns({ events, nodes: [1, 2] })
  assert.equal(turns.get(1), 1)
  assert.equal(turns.get(2), 3)
})

test('rollback shadows every admitted input of the reply without crossing the prior round', () => {
  const player = (seq, text) => ({
    seq, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
  })
  const events = [
    player(0, 'prior input'),
    { seq: 1, type: 'assistant/message', data: { turn: 1, message: { source: modelSource() } } },
    { seq: 2, type: 'turn/start', data: { turn: 2 } },
    player(3, 'start'),
    { seq: 4, type: 'tool/result', data: {} },
    player(5, 'steer'),
    { seq: 6, type: 'assistant/message', data: { turn: 2, step: 2, message: { source: modelSource() } } },
    { seq: 7, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }
  ]
  assert.deepEqual(locateRollbackSurface({ events, nodes: [0, 1, 3, 4, 5, 6] }).shadowedSeqs, [3, 4, 5, 6])
})
