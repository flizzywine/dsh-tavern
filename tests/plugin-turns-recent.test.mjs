import test from 'node:test'
import assert from 'node:assert/strict'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'

function reader({ rounds = 60, recent = true, sceneState = async () => null } = {}) {
  const messages = [{ role: 'assistant', greeting: true, text: '第 1 轮开场白' }]
  for (let turn = 2; turn <= rounds; turn++) messages.push({ role: 'user' }, { role: 'assistant', turn, text: `第 ${turn} 轮正文` })
  const calls = { whole: 0, sceneTurns: [] }
  const game = { id: 'c', sessionId: 's', mode: 'story' }
  const pluginTurns = createPluginTurnReader({
    sessionState: async () => { calls.whole++; return { ...game, messages } },
    recentState: recent ? async (_id, count) => ({ ...game, messages: messages.slice(-count), messagesFrom: Math.max(0, messages.length - count) }) : undefined,
    sceneState: async (id, turns) => { calls.sceneTurns.push(turns); return sceneState(id, turns, game, messages) },
    header: async () => ({ settleStatus: 'done' }),
    slice: async () => null, fullChat: async () => null, readChatCard: async () => null
  })
  return { pluginTurns, calls, messages }
}

test('插件读最近一轮只读最近几层楼；读很早的一轮才退回完整摘要', async () => {
  const { pluginTurns, calls } = reader()
  // sceneState is null: material stops at the scene target, after locating the floor.
  assert.equal(await pluginTurns.readLatestSettledTurn('s'), null)
  assert.equal(calls.whole, 0)
  assert.equal(await pluginTurns.readTurn('s', 3), null)
  assert.equal(calls.whole, 1)
})

test('readHistory 一次批量读取指定轮次范围，最近轮次不回退完整摘要，跨早轮次自动回退', async () => {
  const { pluginTurns, calls } = reader({
    sceneState: async (_id, _turns, game, messages) => ({ ...game, messages })
  })
  const recentRows = await pluginTurns.readHistory('s', 55, 59)
  assert.deepEqual(recentRows, [
    { turn: 55, text: '第 55 轮正文' },
    { turn: 56, text: '第 56 轮正文' },
    { turn: 57, text: '第 57 轮正文' },
    { turn: 58, text: '第 58 轮正文' },
    { turn: 59, text: '第 59 轮正文' }
  ])
  assert.equal(calls.whole, 0)
  assert.deepEqual(calls.sceneTurns, [[55, 56, 57, 58, 59]])

  const earlyRows = await pluginTurns.readHistory('s', 1, 2)
  assert.deepEqual(earlyRows, [
    { turn: 1, text: '第 1 轮开场白' },
    { turn: 2, text: '第 2 轮正文' }
  ])
  assert.equal(calls.whole, 1)
  assert.deepEqual(await pluginTurns.readHistory('s', 5, 3), [])
})
