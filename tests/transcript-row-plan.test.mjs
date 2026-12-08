import test from 'node:test'
import assert from 'node:assert/strict'
import { createTranscriptFold, planTranscriptRows, planShowsRow, planStoryTurn, repairCardFloorTurns } from '../tavern-plugin/lib/domain/transcript-row-plan.js'

const model = { kind: 'model', provider: 'test', model: 'test' }
const story = n => ({ source: { ...model, tavernStoryTurn: n } })
const reply = (seq, turn, text, extra = {}, step = 1) => ({ seq, type: 'assistant/message', surfaceOp: 'append', data: { turn, step, message: { role: 'assistant', content: [{ type: 'text', text }], source: model, ...extra } } })
const input = (seq, source = { kind: 'user' }) => ({ seq, type: 'user/message', surfaceOp: 'append', data: { role: 'user', content: [{ type: 'text', text: '输入' }], source } })
const mark = (seq, type, turn, step = 1) => ({ seq, type, data: { turn, step, reason: { kind: 'completed' } } })
const floors = turns => turns.flatMap(turn => [{ role: 'user' }, { role: 'assistant', turn }])
const chat = turns => ({ messages: floors(turns) })
const plain = plan => Object.fromEntries(Object.keys(plan).map(key => [key, plan[key]]))
// A round as the log writes it, numbered from `seq`.
function round(seq, turn, text = '正文') {
  return [mark(seq, 'turn/start', turn), input(seq + 1), reply(seq + 2, turn, text), mark(seq + 3, 'step/end', turn), mark(seq + 4, 'turn/end', turn)]
}

test('最后一轮还在跑、或失败停在那里：这一轮原样显示；回退掉的和作废的生成期回合藏起来', () => {
  const running = [...round(0, 1), mark(5, 'turn/start', 2), input(6)]
  assert.deepEqual(plain(planTranscriptRows({ chat: chat([1]), events: running })), {})
  const failed = [...running, reply(7, 2, '半截'), mark(8, 'step/end', 2), { seq: 9, type: 'turn/end', data: { turn: 2, reason: { kind: 'error' } } }]
  assert.deepEqual(plain(planTranscriptRows({ chat: chat([1]), events: failed })), {})
  // A completed turn the save lacks was rolled back (rounds are saved before the turn ends).
  const rolledBack = [...running, reply(7, 2, '回退了'), mark(8, 'step/end', 2), mark(9, 'turn/end', 2)]
  assert.deepEqual(plain(planTranscriptRows({ chat: chat([1]), events: rolledBack })), { 2: { input: 0, reply: 0 } })
  const attempt = [...round(0, 1), mark(5, 'turn/start', 2), input(6, { kind: 'plugin', plugin: 'dsh-tavern-regen' }), reply(7, 2, '作废'), mark(8, 'step/end', 2), mark(9, 'turn/end', 2)]
  assert.deepEqual(plain(planTranscriptRows({ chat: chat([1]), events: attempt })), { 2: { input: 0, reply: 0 } })
})

// The fold is fed in pieces in the app: one event at a time, the save from the first
// changed floor on. Any order of feeding must land on the plan fed everything at once.
test('逐条喂入日志、按变化喂入存档，结果和一次喂完完全相同', () => {
  const regen = [...round(0, 1, '旧'), mark(5, 'turn/start', 2), input(6, { kind: 'plugin', plugin: 'dsh-tavern-regen' }), reply(7, 2, '新'), mark(8, 'step/end', 2), mark(9, 'turn/end', 2),
    mark(10, 'turn/start', 3), { seq: 11, type: 'assistant/message', surfaceOp: { op: 'replace', start: 2, end: 7 }, data: { turn: 3, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '新' }], ...story(1) } } },
    mark(12, 'step/end', 3), mark(13, 'turn/end', 3), ...round(14, 4)]
  const save = floors([1, 4])
  const whole = plain(planTranscriptRows({ chat: { messages: save }, events: regen }))
  const fold = createTranscriptFold()
  fold.setFloors(0, save.slice(0, 2))
  for (let index = 0; index < regen.length; index++) {
    fold.addEvents(regen.slice(0, index + 1))
    if (index === 15) fold.setFloors(2, save.slice(2))
    fold.result()
  }
  assert.deepEqual(plain(fold.result()), whole)
  // A rollback of the last round, then the round played again.
  fold.setFloors(2, [])
  fold.setFloors(2, save.slice(2))
  assert.deepEqual(plain(fold.result()), whole)
})

// A long game, every 5th round regenerated once (attempt turn + projection edit turn).
// Count the log events the window plan touches: it must not grow with the game.
// #311: an old save repaired many times and rolled back twice. The log's prose is
// replaced by placeholders (tests/fixtures/transcript/issue-311.json); the save holds the
// opening and rounds 2, 3, 5 and 12.
test('#311 旧存档：只画存档里五轮各一份输入与正文，修复副本与已回退的轮都不画', async () => {
  const { readFile } = await import('node:fs/promises')
  const { events } = JSON.parse(await readFile(new URL('./fixtures/transcript/issue-311.json', import.meta.url), 'utf8'))
  const messages = [{ role: 'assistant', greeting: true, turn: 1 }, ...[2, 3, 5, 12].flatMap(turn => [{ role: 'user', turn }, { role: 'assistant', turn }])]
  const plan = planTranscriptRows({ chat: { messages }, events })
  const turns = [...new Set(events.filter(event => event.type === 'turn/start').map(event => event.data.turn))]
  const shown = kind => turns.filter(turn => planShowsRow(plan, { turn, kind }))
  assert.deepEqual(shown('user'), [1, 2, 3, 5, 12])
  assert.deepEqual(shown('assistant-step'), [1, 2, 3, 11, 14])
  assert.deepEqual([11, 14].map(turn => planStoryTurn(plan, turn)), [5, 12])
})

// 卡片模式提交的楼层曾不带 DSH 回合号，计划按位置推断；一轮纯图片输入没有用户楼层，
// 之后每轮都错位，流式结束（不再是进行中的回合）后最新一轮被当成漂移藏掉。
test('卡片模式存档缺少回合号：修复后最新一轮和纯图片输入都不再被藏起来', () => {
  const events = [...round(0, 1), ...round(5, 2), ...round(10, 3)]
  const messages = [
    { role: 'user', text: '一' },
    { role: 'assistant', text: '甲' },
    { role: 'assistant', text: '乙' },
    { role: 'user', text: '三' },
    { role: 'assistant', text: '丙' }
  ]
  const chat = { mode: 'card', messages, nativeCommits: {
    1: { turn: 1, userText: '一' }, 2: { turn: 2, userText: '' }, 3: { turn: 3, userText: '三' }
  } }
  assert.deepEqual(plain(planTranscriptRows({ chat, events })), {})
  const imageOnly = { mode: 'card', messages: messages.slice(0, 3), nativeCommits: { 1: { turn: 1, userText: '一' }, 2: { turn: 2, userText: '' } } }
  const plan = planTranscriptRows({ chat: imageOnly, events: events.slice(0, 10) })
  assert.deepEqual(plain(plan), {})
  assert.equal(planShowsRow(plan, { turn: 2, kind: 'user' }), true)
  assert.equal(planShowsRow(plan, { turn: 2, kind: 'assistant-step' }), true)
  // 用户文本对不上说明提交与楼层错位，宁可不修也不猜。
  const mismatch = messages.slice(0, 2)
  assert.equal(repairCardFloorTurns(mismatch, { 1: { turn: 1, userText: '别的话' } }), mismatch)
})

// 缓存命中的视图只拿会话状态重算可见性字段，楼层摘要里没有正文：按位置配对，
// 否则线上「全量修复一次、之后被旧计划覆盖」的问题会重现。
test('会话状态投影的楼层没有正文，也按位置补回回合号', () => {
  const events = [...round(0, 1), ...round(5, 2), ...round(10, 3)]
  const stateMessages = [
    { role: 'user' }, { role: 'assistant' }, { role: 'assistant' }, { role: 'user' }, { role: 'assistant' }
  ]
  const chat = { mode: 'card', messages: stateMessages, nativeCommits: {
    1: { turn: 1, userText: '一' }, 2: { turn: 2, userText: '' }, 3: { turn: 3, userText: '三' }
  } }
  const repaired = repairCardFloorTurns(stateMessages, chat.nativeCommits)
  assert.deepEqual(repaired.map(message => [message.role, message.turn ?? null]),
    [['user', 1], ['assistant', 1], ['user', 2], ['assistant', 2], ['user', 3], ['assistant', 3]])
  assert.deepEqual(plain(planTranscriptRows({ chat, events })), {})
  assert.equal(planShowsRow(planTranscriptRows({ chat, events }), { turn: 3, kind: 'user' }), true)
})
