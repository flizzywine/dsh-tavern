import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, name } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/index.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { buildGuideRequest, resolveTurnGuides } from '../tavern-plugin/lib/domain/turn-guides.js'

const GUIDE_PREFIX = '【侧边导演方向参考（仅作本轮大致走向参考；具体场景衔接、节奏、台词、角色反应与细节请结合当前剧情和人物性格自由发挥，不必机械照搬）】\n'

test('统一 Guide 注入模块：同一轮正文、结算、演出导演对齐，候选项与下一轮正文对齐', async () => {
  const records = new Map()
  const handlers = new Map()
  const story = [{ turn: 1, text: '开场白。' }]
  let latest = 1
  let guideSource
  const tavern = {
    capabilities: { guideSource: 1, taskHistoryRecall: 1 },
    handle(key, handler) { handlers.set(key, handler) },
    member() { return () => {} },
    guideSource({ text }) { guideSource = text },
    async readGameData({ gameId }) { return structuredClone(records.get(gameId) ?? null) },
    async saveGameData({ gameId, data }) { records.set(gameId, structuredClone(data)) },
    async getTurnState() { return { turn: latest, textVersion: 'v' + latest, generating: false, settled: true } },
    async getHistory({ from, to }) { return story.filter(row => row.turn >= from && row.turn <= to) },
    async publishState() {}
  }
  apply({ tavern, effect() {} })

  const guideSections = async (gameId, options) => {
    const text = await guideSource({ gameId, ...(options || {}) })
    return text ? [{ text }] : []
  }
  const planner = createContextPlanner({ prompt: () => '', guideSections })
  const card = { name: '角色' }
  const chatAt = turn => ({
    sessionId: 'game',
    mode: 'story',
    guides: [{ text: '保持克制叙事' }],
    messages: story.filter(row => row.turn <= turn).map(row => ({ role: 'assistant', turn: row.turn, text: row.text }))
  })

  await handlers.get(name + '/set-queue')({ gameId: 'game', items: ['第一轮：雨夜敲门', '第二轮：递出密信'] })

  // 第 1 轮结束后：候选项与 read-material 对齐即将到来的第 2 轮正文
  const chat1 = chatAt(1)
  const candForTurn2 = await planner.plan({
    purpose: 'candidate', card, chat: chat1, task: '生成候选',
    guideRequest: buildGuideRequest({ stage: 'candidate', chat: chat1 })
  })
  const materialForTurn2 = await resolveTurnGuides({ stage: 'read-material', chat: chat1, guideSections })
  const bodyTurn2 = await planner.plan({
    purpose: 'body', card, chat: chat1,
    guideRequest: buildGuideRequest({ stage: 'body', turn: 2, storyTurn: 2, beforeBody: true })
  })
  assert.match(candForTurn2.guideText, /保持克制叙事[\s\S]*第一轮：雨夜敲门/)
  assert.deepEqual(materialForTurn2.texts, ['保持克制叙事', GUIDE_PREFIX + '第一轮：雨夜敲门'])
  assert.match(bodyTurn2.text, /保持克制叙事[\s\S]*第一轮：雨夜敲门/)

  // 第 2 轮正文落盘后：结算、演出导演和第 2 轮重生成仍对齐第 2 轮；候选项与第 3 轮正文对齐第 3 轮
  story.push({ turn: 2, text: '雨夜响起敲门声。' })
  latest = 2
  const chat2 = chatAt(2)
  const settlementTurn2 = await resolveTurnGuides({ stage: 'settlement', chat: chat2, turn: 2, guideSections })
  const stageTurn2 = await planner.plan({
    purpose: 'stage-director', card, chat: chat2, task: '',
    guideRequest: buildGuideRequest({ stage: 'stage-director', turn: 2 })
  })
  const regenTurn2 = await resolveTurnGuides({
    stage: 'regeneration-cache', chat: chat2, turn: 3, storyTurn: 2, includeManual: false, guideSections
  })
  assert.deepEqual(settlementTurn2.texts, ['保持克制叙事', GUIDE_PREFIX + '第一轮：雨夜敲门'])
  assert.match(stageTurn2.dynamicText, /保持克制叙事[\s\S]*第一轮：雨夜敲门/)
  assert.doesNotMatch(stageTurn2.dynamicText, /第二轮：递出密信/)
  assert.deepEqual(regenTurn2.texts, [GUIDE_PREFIX + '第一轮：雨夜敲门'])

  const candForTurn3 = await planner.plan({
    purpose: 'candidate', card, chat: chat2, task: '生成候选',
    guideRequest: buildGuideRequest({ stage: 'candidate', chat: chat2 })
  })
  const bodyTurn3 = await planner.plan({
    purpose: 'body', card, chat: chat2,
    guideRequest: buildGuideRequest({ stage: 'body', turn: 3, storyTurn: 3, beforeBody: true })
  })
  assert.match(candForTurn3.guideText, /第二轮：递出密信/)
  assert.match(bodyTurn3.text, /第二轮：递出密信/)

  // 第 2 轮落盘后清空待用队列：第 2 轮的结算和演出仍读到第 2 轮已用 Guide，第 3 轮候选和正文不再注入导演 Guide
  await handlers.get(name + '/set-queue')({ gameId: 'game', items: [], used: 1 })
  const settlementTurn2AfterClear = await resolveTurnGuides({ stage: 'settlement', chat: chat2, turn: 2, guideSections })
  const stageTurn2AfterClear = await planner.plan({
    purpose: 'stage-director', card, chat: chat2, task: '',
    guideRequest: buildGuideRequest({ stage: 'stage-director', turn: 2 })
  })
  const candForTurn3AfterClear = await planner.plan({
    purpose: 'candidate', card, chat: chat2, task: '生成候选',
    guideRequest: buildGuideRequest({ stage: 'candidate', chat: chat2 })
  })
  assert.deepEqual(settlementTurn2AfterClear.texts, ['保持克制叙事', GUIDE_PREFIX + '第一轮：雨夜敲门'])
  assert.match(stageTurn2AfterClear.dynamicText, /第一轮：雨夜敲门/)
  assert.doesNotMatch(candForTurn3AfterClear.guideText, /侧边导演方向参考/)
})
