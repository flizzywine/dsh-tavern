import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { buildUpdatedGuideQueue, committedStoryTurns, createDirectorGuideQueues, guideTextForChatTurn, inspectGuideQueue } from '../tavern-plugin/lib/domain/director-guide-queue.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { registerRunningUserPlugin } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createPluginApiBridge } from '../tavern-plugin/lib/host/plugin-api-bridge.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { registerDirectorGuideTools } from '../tavern-plugin/lib/tools/director-guide.js'
import { apply, name } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/index.js'

const reply = turn => ({ role: 'assistant', turn, text: `正文${turn}` })

test('隐藏已保存的历史或尾轮不退回 Guide，再保存仍保留消费记录', () => {
  const used = [{ turn: 2, text: 'old' }, { turn: 3, text: 'last' }]
  const queue = { used, afterTurn: 3, pending: ['next'] }
  const chat = { messages: [{ ...reply(2), tavernHidden: true }, reply(3)] }
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'next')
  chat.messages[1].hidden = true
  assert.deepEqual(buildUpdatedGuideQueue(chat, queue, ['next']), queue)
})

test('隐藏的已提交正文仍扣一次 Guide，已记账的轮次不再扣', () => {
  const chat = { messages: [{ ...reply(2), is_hidden: true }, reply(3)] }
  const queue = { afterTurn: 1, pending: ['first', 'second', 'next'] }
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'next')
  queue.used = [{ turn: 3, text: 'second' }]
  queue.pending = ['first', 'next']
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'next')
})

test('入队前的轮次重生成或中断不提前注入，保存后按轮次取待用 Guide', () => {
  const queue = { afterTurn: 3, pending: ['next', 'later'] }
  const chat = { messages: [reply(2), { ...reply(3), regenerationDiscarded: true }, { ...reply(3), incomplete: true }] }
  assert.equal(guideTextForChatTurn(chat, queue, 3), '')
  assert.equal(guideTextForChatTurn(chat, queue, 5), 'later')
  chat.messages.at(-1).incomplete = false
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'next')
  chat.messages.push(reply(4))
  assert.deepEqual(inspectGuideQueue(chat, queue).pending, ['later'])
})

test('真实尾部回退只重放对应轮的 Guide，未保存不扣，保存后不重复', () => {
  const queue = { used: [{ turn: 3, text: 'third' }, { turn: 4, text: 'fourth' }], afterTurn: 4, pending: ['next'] }
  const chat = { messages: [reply(2), { ...reply(3), incomplete: true }] }
  assert.equal(guideTextForChatTurn(chat, queue, 3), 'third')
  assert.deepEqual(inspectGuideQueue(chat, queue).pending, ['third', 'fourth', 'next'])
  chat.messages.at(-1).incomplete = false
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'fourth')
  chat.messages.push(reply(4))
  assert.equal(guideTextForChatTurn(chat, queue, 5), 'next')
})

test('无开场白首轮和未提交跳号轮次仍取队首待用 Guide', () => {
  const chat = { messages: [{ role: 'user', text: '开局输入' }] }
  const queue = { afterTurn: 0, pending: ['first', 'second'] }
  assert.equal(guideTextForChatTurn(chat, queue, 2), 'first')
  assert.equal(guideTextForChatTurn(chat, queue, 3), 'second')
  const gapped = { messages: [reply(1), { role: 'user', text: 'u1' }, { role: 'assistant', turn: 2, incomplete: true, text: '半截' }, { role: 'user', text: 'u2' }] }
  assert.equal(guideTextForChatTurn(gapped, { afterTurn: 1, pending: ['first', 'second'] }, 3), 'first')
  const explicitSeq = {
    messages: [
      { role: 'user', text: 'u1' },
      { role: 'assistant', turn: 1, text: 'a1' },
      { role: 'user', text: 'u2' },
      { role: 'assistant', turn: 2, text: 'a2' },
      { role: 'user', text: 'u3' },
      { role: 'user', text: 'u3b' },
    ],
  }
  const seqQueue = { afterTurn: 2, used: [{ turn: 1, text: 'g1' }, { turn: 2, text: 'g2' }], pending: ['g3', 'g4'] }
  assert.equal(guideTextForChatTurn(explicitSeq, seqQueue, 3), 'g3')
  assert.equal(guideTextForChatTurn(explicitSeq, seqQueue, 4), 'g4')
  const jumped = { messages: [{ role: 'assistant', turn: 5, text: 'a5' }, { role: 'user', text: 'u6' }, { role: 'assistant', text: 'a6' }] }
  assert.equal(committedStoryTurns(jumped).at(-1).turn, 6)
})

test('同时存在未记账历史轮次与尾部回退时先扣历史再前置退回项并保持升序', () => {
  const queue = { afterTurn: 1, used: [{ turn: 5, text: 'fifth' }, { turn: 4, text: 'fourth' }], pending: ['second', 'third', 'next'] }
  const chat = { messages: [reply(2), reply(3)] }
  const inspected = inspectGuideQueue(chat, queue)
  assert.deepEqual(inspected.used, [{ turn: 2, text: 'second' }, { turn: 3, text: 'third' }])
  assert.deepEqual(inspected.pending, ['fourth', 'fifth', 'next'])
})

test('无显式 turn 的隐藏消息在含/不含隐藏视图中保持一致轮次并清空 pendingUser', () => {
  const chat = {
    messages: [
      { role: 'user', text: '秘密输入', hidden: true },
      { role: 'assistant', text: '秘密回复', hidden: true },
      { role: 'user', text: '可见输入' },
      { role: 'assistant', text: '可见回复' },
    ],
  }
  const visible = committedStoryTurns(chat)
  const all = committedStoryTurns(chat, { includeHidden: true })
  assert.equal(visible.length, 1)
  assert.equal(visible[0].turn, all.at(-1).turn)
  assert.equal(visible[0].input, '可见输入')
  const mixed = {
    messages: [
      { role: 'user', text: '旧可见输入' },
      { role: 'assistant', text: '隐藏回复', is_hidden: true },
      { role: 'assistant', text: '后续回复' },
    ],
  }
  assert.equal(committedStoryTurns(mixed)[0].input, '')
  const emptyHidden = {
    messages: [
      { role: 'user', text: '保留输入' },
      { role: 'assistant', text: '', hidden: true },
      { role: 'assistant', text: '可见回复' },
    ],
  }
  assert.equal(committedStoryTurns(emptyHidden)[0].input, committedStoryTurns(emptyHidden, { includeHidden: true })[0].input)
})

test('尾部回退叠加未提交跳号重放时不吞掉待用 Guide，退回仅剩开场白时退回 turn 1 Guide', () => {
  const queue = { used: [{ turn: 3, text: 'third' }, { turn: 4, text: 'fourth' }], afterTurn: 4, pending: ['next'] }
  const chat = { messages: [reply(2), { ...reply(3), incomplete: true }, { role: 'user', text: 'u4' }] }
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'third')
  chat.messages.push(reply(4))
  const saved = inspectGuideQueue(chat, queue)
  assert.deepEqual(saved.used, [{ turn: 4, text: 'third' }])
  assert.deepEqual(saved.pending, ['fourth', 'next'])
  assert.equal(guideTextForChatTurn(chat, queue, 4), 'third')
  const greetingOnly = { messages: [{ role: 'assistant', turn: 1, text: '开场白', greeting: true }] }
  const resetQueue = { used: [{ turn: 1, text: 'first-turn-guide' }], afterTurn: 1, pending: ['later'] }
  const afterReset = inspectGuideQueue(greetingOnly, resetQueue)
  assert.deepEqual(afterReset.used, [])
  assert.deepEqual(afterReset.pending, ['first-turn-guide', 'later'])
  assert.equal(guideTextForChatTurn(greetingOnly, resetQueue, 1), '')
  const olderGap = { messages: [{ ...reply(2), incomplete: true }, reply(3), reply(4)] }
  const olderGapQueue = { afterTurn: 4, used: [{ turn: 3, text: 'g3' }], pending: ['g5'] }
  const olderGapResult = inspectGuideQueue(olderGap, olderGapQueue)
  assert.deepEqual(olderGapResult.used, [{ turn: 3, text: 'g3' }])
  assert.deepEqual(olderGapResult.pending, ['g5'])
  assert.equal(olderGapResult.afterTurn, 4)
  const barrierQueue = { used: [{ turn: 3, text: 'g3' }], afterTurn: 5, pending: ['g6'] }
  const rewound = { messages: [reply(2)] }
  assert.equal(guideTextForChatTurn(rewound, barrierQueue, 3), 'g3')
  assert.equal(guideTextForChatTurn(rewound, barrierQueue, 4), '')
  assert.equal(guideTextForChatTurn(rewound, barrierQueue, 6), 'g6')
  const skipped = { messages: [reply(2), { ...reply(3), incomplete: true }, { role: 'user', text: 'u4' }, reply(4)] }
  assert.equal(inspectGuideQueue(skipped, barrierQueue).afterTurn, 5)
  assert.equal(guideTextForChatTurn(skipped, barrierQueue, 5), '')
  assert.equal(guideTextForChatTurn(skipped, barrierQueue, 6), 'g6')
  const userJump = { messages: [reply(1), { role: 'user', turn: 5, text: 'u5' }, { role: 'assistant', text: 'a5' }] }
  assert.equal(committedStoryTurns(userJump).at(-1).turn, 5)
  const hiddenExplicit = { messages: [{ role: 'assistant', turn: 5, text: '秘密', hidden: true }, { role: 'user', text: 'u6' }, { role: 'assistant', text: 'a6' }] }
  assert.equal(committedStoryTurns(hiddenExplicit)[0].turn, 6)
  assert.equal(committedStoryTurns(hiddenExplicit, { includeHidden: true }).at(-1).turn, 6)
  const emptyAbort = { messages: [reply(2), { role: 'assistant', turn: 3, text: '' }, { role: 'user', text: 'u4' }, reply(4)] }
  const emptyAbortQueue = { used: [{ turn: 3, text: 'third' }, { turn: 4, text: 'fourth' }], afterTurn: 4, pending: ['next'] }
  assert.deepEqual(inspectGuideQueue(emptyAbort, emptyAbortQueue).pending, ['fourth', 'next'])
  const sparse = { used: [{ turn: 3, text: 'g3' }, { turn: 6, text: 'g6' }], afterTurn: 6, pending: ['g7'] }
  assert.equal(guideTextForChatTurn({ messages: [reply(2)] }, sparse, 4), '')
  assert.equal(guideTextForChatTurn({ messages: [reply(2)] }, sparse, 6), 'g6')
  assert.equal(guideTextForChatTurn({ messages: [reply(2), { ...reply(3), incomplete: true }] }, { afterTurn: 3, pending: ['next'] }), '')
  const staleInput = { messages: [{ role: 'user', text: 'u2' }, { role: 'assistant', turn: 2, incomplete: true, text: '半截' }, { role: 'user', text: '' }, { role: 'assistant', turn: 3, text: 'a3' }] }
  assert.equal(committedStoryTurns(staleInput)[0].input, '')
  const greetingRetry = { messages: [{ role: 'assistant', turn: 1, text: '开场白', greeting: true }, reply(2)] }
  const greetingRetryQueue = { used: [{ turn: 1, text: 'first-turn-guide' }], afterTurn: 1, pending: ['later'] }
  assert.deepEqual(inspectGuideQueue(greetingRetry, greetingRetryQueue).used, [{ turn: 2, text: 'first-turn-guide' }])
  assert.deepEqual(inspectGuideQueue(greetingRetry, greetingRetryQueue).pending, ['later'])
  const discardedReopen = { messages: [reply(2), { role: 'user', turn: 3, text: 'u3' }, { ...reply(3), regenerationDiscarded: true }, reply(4)] }
  const discardedReopenQueue = { used: [{ turn: 3, text: 'third' }, { turn: 4, text: 'fourth' }], afterTurn: 4, pending: ['next'] }
  assert.deepEqual(inspectGuideQueue(discardedReopen, discardedReopenQueue).used, [{ turn: 4, text: 'third' }])
  assert.deepEqual(inspectGuideQueue(discardedReopen, discardedReopenQueue).pending, ['fourth', 'next'])
  const explicitFirst = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', turn: 1, text: 'a1' }] }
  assert.equal(committedStoryTurns(explicitFirst)[0].input, 'u1')
  const explicitJump = { messages: [reply(1), { role: 'user', text: 'u5' }, { role: 'assistant', turn: 5, text: 'a5' }] }
  assert.equal(committedStoryTurns(explicitJump)[1].input, 'u5')
  assert.equal(guideTextForChatTurn({ messages: [{ role: 'user', text: 'u1' }] }, { afterTurn: 0, pending: ['g1', 'g2'] }, 1), 'g1')
  const discardedNoTurn = { messages: [{ role: 'user', text: 'u2' }, { role: 'assistant', turn: 2, regenerationDiscarded: true, text: '废稿' }, { role: 'user', text: '' }, { role: 'assistant', text: 'a3' }] }
  assert.equal(committedStoryTurns(discardedNoTurn)[0].turn, 3)
  assert.equal(committedStoryTurns(discardedNoTurn)[0].input, '')
  const gapQueue = { afterTurn: 1, used: [{ turn: 5, text: 'fifth' }], pending: ['second', 'third', 'fourth'] }
  const gapChat = { messages: [reply(2), reply(3)] }
  assert.equal(guideTextForChatTurn(gapChat, gapQueue, 4), 'fourth')
  assert.equal(guideTextForChatTurn(gapChat, gapQueue), 'fourth')
  assert.equal(inspectGuideQueue({ messages: [reply(2), reply(3), reply(4)] }, gapQueue).pending.join(','), 'fifth')
  const firstDraftChat = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', turn: 1, regenerationDiscarded: true, text: '废稿' }] }
  assert.equal(guideTextForChatTurn(firstDraftChat, { afterTurn: 0, pending: ['g1', 'g2'] }, 1), 'g1')
  assert.equal(guideTextForChatTurn(firstDraftChat, { afterTurn: 1, pending: ['g2'] }), '')
  const trimmedJump = { messages: [reply(1), { role: 'user', text: 'u5' }, { role: 'assistant', turn: 5, text: 'a5' }] }
  const trimmedJumpQueue = { afterTurn: 5, used: [{ turn: 2, text: 'g2' }, { turn: 5, text: 'g5' }], pending: ['g6'] }
  assert.deepEqual(inspectGuideQueue(trimmedJump, trimmedJumpQueue).used, [{ turn: 2, text: 'g2' }, { turn: 5, text: 'g5' }])
  assert.deepEqual(inspectGuideQueue(trimmedJump, trimmedJumpQueue).pending, ['g6'])
  const discardedInput = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', regenerationDiscarded: true, text: '废稿' }, { role: 'assistant', turn: 1, text: 'a1' }] }
  assert.equal(committedStoryTurns(discardedInput)[0].input, 'u1')
  const preGapSaved = inspectGuideQueue({ messages: [{ role: 'assistant', turn: 1, text: '开场白', greeting: true }, reply(2), reply(3)] }, { afterTurn: 1, used: [{ turn: 1, text: 'first' }, { turn: 5, text: 'fifth' }], pending: ['third', 'fourth'] })
  assert.deepEqual(preGapSaved.used, [{ turn: 2, text: 'first' }, { turn: 3, text: 'third' }])
  assert.deepEqual(preGapSaved.pending, ['fourth', 'fifth'])
  const startedGap = { messages: [reply(2), { ...reply(3), incomplete: true }, { role: 'user', text: 'u4' }] }
  assert.deepEqual(inspectGuideQueue(startedGap, gapQueue).pending, ['third', 'fifth', 'fourth'])
  const internalGapChat = { messages: [reply(2), reply(3)] }
  const internalGapQueue = { afterTurn: 1, used: [{ turn: 4, text: 'fourth' }, { turn: 6, text: 'sixth' }], pending: ['second', 'third', 'fifth'] }
  assert.equal(guideTextForChatTurn(internalGapChat, internalGapQueue, 5), 'fifth')
  assert.equal(guideTextForChatTurn({ messages: [reply(2), reply(3), reply(4)] }, internalGapQueue, 5), 'fifth')
  assert.equal(guideTextForChatTurn({ messages: [{ role: 'user', text: '开局输入' }] }, { afterTurn: 0, used: [{ turn: 2, text: 'g2' }], pending: ['fresh1'] }, 2), 'g2')
  assert.equal(guideTextForChatTurn({ messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', regenerationDiscarded: true, text: '废稿' }] }, { afterTurn: 0, pending: ['g1', 'g2'] }, 1), 'g1')
  const shiftedChat = { messages: [{ role: 'assistant', turn: 2, incomplete: true, text: 'x' }, { role: 'assistant', turn: 3, text: 'a3' }] }
  const shiftedQueue = { afterTurn: 1, used: [{ turn: 2, text: 'g2' }, { turn: 3, text: 'g3' }, { turn: 5, text: 'g5' }], pending: ['fresh'] }
  assert.deepEqual(inspectGuideQueue(shiftedChat, shiftedQueue).pending, ['g3', 'g5', 'fresh'])
  assert.equal(guideTextForChatTurn(shiftedChat, shiftedQueue, 5), 'g5')
  const trimmedRetry = { messages: [reply(1), { role: 'user', text: 'u5' }, { role: 'assistant', turn: 5, regenerationDiscarded: true, text: 'a5' }] }
  const trimmedRetryQueue = { afterTurn: 5, used: [{ turn: 2, text: 'g2' }, { turn: 5, text: 'g5' }], pending: ['g6'] }
  assert.deepEqual(inspectGuideQueue(trimmedRetry, trimmedRetryQueue).used, [{ turn: 2, text: 'g2' }])
  assert.deepEqual(inspectGuideQueue(trimmedRetry, trimmedRetryQueue).pending, ['g5', 'g6'])
  assert.equal(guideTextForChatTurn(trimmedRetry, trimmedRetryQueue, 5), 'g5')
  const rewoundFirst = { messages: [{ role: 'user', text: 'u1' }] }
  const rewoundFirstQueue = { used: [{ turn: 1, text: 'g1' }], afterTurn: 1, pending: ['g2'] }
  assert.deepEqual(inspectGuideQueue(rewoundFirst, rewoundFirstQueue).used, [])
  assert.deepEqual(inspectGuideQueue(rewoundFirst, rewoundFirstQueue).pending, ['g1', 'g2'])
  assert.equal(guideTextForChatTurn(rewoundFirst, rewoundFirstQueue), 'g1')
  const rewoundDraft = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', regenerationDiscarded: true, text: '废稿' }] }
  assert.deepEqual(inspectGuideQueue(rewoundDraft, rewoundFirstQueue).pending, ['g1', 'g2'])
  assert.equal(guideTextForChatTurn(rewoundDraft, { afterTurn: 1, pending: ['g2'] }), '')
  const multiUserJump = { messages: [{ role: 'user', turn: 2, text: 'u2' }, { role: 'user', text: 'u5' }, { role: 'assistant', regenerationDiscarded: true, text: '废稿' }, { role: 'assistant', turn: 5, text: 'a5' }] }
  assert.equal(committedStoryTurns(multiUserJump)[0].input, 'u5')
  const implicitFirstSaved = inspectGuideQueue({ messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', text: 'a1' }] }, rewoundFirstQueue)
  assert.deepEqual(implicitFirstSaved.used, [{ turn: 2, text: 'g1' }])
  assert.deepEqual(implicitFirstSaved.pending, ['g2'])
  const implicitSkipSaved = inspectGuideQueue({ messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', incomplete: true, text: '半截' }, { role: 'user', text: 'u2' }, { role: 'assistant', turn: 3, text: 'a3' }] }, rewoundFirstQueue)
  assert.deepEqual(implicitSkipSaved.used, [{ turn: 3, text: 'g1' }])
  assert.deepEqual(implicitSkipSaved.pending, ['g2'])
  const explicitFirstDraft = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', turn: 1, incomplete: true, text: '半截' }, { role: 'user', text: 'u2' }] }
  assert.equal(guideTextForChatTurn(explicitFirstDraft, { afterTurn: 1, pending: ['g2'] }), 'g2')
  assert.deepEqual(inspectGuideQueue(explicitFirstDraft, { afterTurn: 0, used: [{ turn: 2, text: 'g2' }], pending: ['f1'] }).pending, ['g2', 'f1'])
  const trimmedFloor = { messages: [reply(1), { role: 'user', turn: 5, text: 'u5' }] }
  const trimmedFloorQueue = { afterTurn: 3, used: [{ turn: 4, text: 'g4' }], pending: ['g5'] }
  assert.equal(inspectGuideQueue(trimmedFloor, trimmedFloorQueue).afterTurn, 4)
  assert.equal(guideTextForChatTurn(trimmedFloor, trimmedFloorQueue, 4), 'g4')
  const secondAfterDraft = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', incomplete: true, text: '半截' }, { role: 'user', text: 'u2' }] }
  assert.equal(guideTextForChatTurn(secondAfterDraft, { afterTurn: 1, pending: ['g2'] }, 2), 'g2')
  assert.equal(guideTextForChatTurn(secondAfterDraft, { afterTurn: 2, pending: ['g3'] }), '')
  const assistantFirst = { messages: [{ role: 'assistant', incomplete: true, text: '半截' }, { role: 'user', text: 'u2' }] }
  assert.equal(guideTextForChatTurn(assistantFirst, { afterTurn: 1, pending: ['g2'] }), 'g2')
  const emptyRetrySameTurn = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', incomplete: true, text: '半截' }, { role: 'user', text: '' }, { role: 'assistant', turn: 2, text: 'a2' }] }
  assert.equal(committedStoryTurns(emptyRetrySameTurn)[0].input, '')
  const unshiftedRewind = { messages: [{ role: 'user', text: 'u1' }] }
  const unshiftedRewindQueue = { used: [{ turn: 2, text: 'g1' }], afterTurn: 2, pending: ['g2'] }
  assert.equal(guideTextForChatTurn(unshiftedRewind, unshiftedRewindQueue), 'g1')
  assert.equal(guideTextForChatTurn(unshiftedRewind, unshiftedRewindQueue, 1), 'g1')
  const unshiftedOrder = { messages: [{ role: 'user', text: '开局输入' }] }
  const unshiftedOrderQueue = { afterTurn: 0, used: [{ turn: 2, text: 'g2' }], pending: ['fresh1'] }
  assert.deepEqual(inspectGuideQueue(unshiftedOrder, unshiftedOrderQueue).pending, ['g2', 'fresh1'])
  assert.equal(guideTextForChatTurn(unshiftedOrder, unshiftedOrderQueue), 'g2')
  const savedUnshifted = { messages: [{ role: 'user', text: 'u1' }, { role: 'assistant', text: 'a1' }] }
  assert.deepEqual(inspectGuideQueue(savedUnshifted, { afterTurn: 1, pending: ['g2'] }).pending, ['g2'])
  const emptyExplicitUser = { messages: [{ role: 'user', text: 'u2' }, { role: 'user', turn: 2, text: '' }, { role: 'assistant', turn: 5, text: 'a5' }] }
  assert.equal(committedStoryTurns(emptyExplicitUser)[0].input, '')
})

async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-shared-guides-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const open = () => createChatPersistence({ store: createChatJournalStore({ dataRoot }) })
  const persistence = open()
  const game = { chatId: 'chat', sessionId: 'game' }
  const initial = await persistence.write({ id: game.chatId, sessionId: game.sessionId,
    messages: [{ role: 'assistant', turn: 1, text: '开场', greeting: true }] })
  const data = createPluginData({ store: createProfileDataStore({ dataRoot }) })
  await data.saveGame({ chatId: game.chatId, owner: name, data: {
    model: { provider: 'test', model: 'director' }, queue: { afterTurn: 1, items: ['旧条目'] }
  } })
  let beforeWrite
  let beforeCommit
  let afterWrite
  let generating = false
  const queues = createDirectorGuideQueues({
    headerForSession: async id => id === game.sessionId ? initial : null,
    pluginData: data, isGenerating: () => generating,
    async updateChat(id, mutate, metadata) {
      const interleave = beforeWrite
      beforeWrite = null
      await interleave?.()
      const saved = await persistence.update(id, mutate, beforeCommit ? { ...metadata, assertCurrent() {
        const prepare = beforeCommit
        beforeCommit = null
        prepare?.()
        metadata.assertCurrent?.()
      } } : metadata)
      const notify = afterWrite
      afterWrite = null
      notify?.()
      return saved
    }
  })
  async function getGuideQueue() {
    const chat = await persistence.readReadOnly(game.chatId)
    return inspectGuideQueue(chat, await queues.read(chat))
  }
  const tools = new Map()
  registerDirectorGuideTools({
    chatForSession: async () => ({ mode: 'card' }), resolveLinkedPlayChat: async () => game,
    getGuideQueue, editGuideQueue: queues.edit, tools: { register: tool => tools.set(tool.name, tool) }
  })
  async function workbench(args) {
    const result = await tools.get('tavern_set_guide').execute(args, {})
    assert.equal(result.ok, true, result.text)
  }
  t.after(registerRunningUserPlugin(name, { runtimeName: name, origin: 'global' }))
  const { pluginApi } = createPluginApiBridge({
    ctx: { get() {} }, dataRoot, backgroundTools: [], presetLibrary: {}, playWorldbooks: {},
    pluginTurns: createPluginTurnReader({
      sessionState: id => id === game.sessionId ? persistence.readSessionState(game.chatId) : null,
      header: () => persistence.readReadOnly(game.chatId),
      sceneState: (_id, turns) => persistence.readSceneImageState(game.chatId, { turns })
    }),
    taskStateReader: { forSession: async () => null }, agentRegistry: new Map(),
    pluginData: data, getGuideQueue, setGuideQueue: queues.set, editGuideQueue: queues.edit
  })
  const plugin = Object.assign(Object.create(pluginApi.service), { ctx: { fiber: { name } } })
  function director(runTask, onRun) {
    const handlers = new Map()
    const tavern = Object.assign(Object.create(plugin), {
      handle: (key, handler) => handlers.set(key, handler),
      member() {}, guideSource() {}, onTimelineChanged() {},
      async publishState(event) { if (event.name === 'director-run' && event.data) onRun?.(event.data) },
      async getHistory() { return [{ turn: 1, text: '开场' }] },
      runTask
    })
    apply({ tavern, effect() {} })
    return (action, args) => handlers.get(name + '/' + action)({ gameId: game.sessionId, ...args })
  }
  return {
    director, workbench, beforeNextWrite(fn) { beforeWrite = fn },
    beforeNextCommit(fn) { beforeCommit = fn },
    afterNextWrite(fn) { afterWrite = fn },
    workbenchRead: exec => tools.get('tavern_get_guide').execute({}, exec),
    workbenchEdit: (args, exec) => tools.get('tavern_set_guide').execute(args, exec),
    editGuideQueue: args => plugin.editGuideQueue({ gameId: game.sessionId, ...args }),
    readTurnState: () => plugin.getTurnState({ gameId: game.sessionId }),
    startGenerating() { generating = true },
    updateStory: mutate => persistence.update(game.chatId, mutate, { source: 'story' }),
    reopen: () => open().read(game.chatId)
  }
}

test('侧栏整表保存拒绝覆盖同一轮中新追加的 Guide', async t => {
  const f = await fixture(t)
  const call = f.director()
  const { guideQueue } = await call('state')
  await f.workbench({ action: 'append', text: '工作台新增' })
  const before = await f.reopen()
  await assert.rejects(call('set-queue', { items: [], used: guideQueue.usedCount, expectedQueue: guideQueue }), /待用 Guide 队列已变化/)
  assert.deepEqual(await f.reopen(), before)
})

test('工作台工具拒绝用读取时的序号修改换位后的条目', async t => {
  const f = await fixture(t)
  const exec = { agent: { session: { id: 'workbench' } } }
  await f.workbenchRead(exec)
  await f.workbench({ action: 'insert', position: 1, items: ['新增队头'] })
  const result = await f.workbenchEdit({ action: 'remove', position: 1 }, exec)
  assert.equal(result.ok, false)
  assert.match(result.text, /待用 Guide 队列已变化/)
  assert.deepEqual((await f.reopen()).directorGuideQueue.pending, ['新增队头', '旧条目'])
})

test('侧边导演按位修改使用先前读取的队列，落盘边界前取消不保存', async t => {
  const f = await fixture(t)
  const activeRun = Promise.withResolvers()
  const call = f.director(async ({ tools }) => {
    const get = tools.find(tool => tool.name === 'get_guide')
    const edit = tools.find(tool => tool.name === 'set_guide')
    const state = await call('state')
    const before = await get.execute()
    assert.deepEqual(before.pending.map(row => row.text), ['旧条目'])
    f.beforeNextWrite(() => f.workbench({ action: 'insert', position: 1, items: ['新增队头'] }))
    const stale = await edit.execute({ action: 'update', position: 1, text: '新内容' })
    assert.equal(stale.ok, false)
    assert.match(stale.error, /待用 Guide 队列已变化/)
    assert.equal(state.phase, 'chat')
    await get.execute()
    const { id: activeRunId } = await activeRun.promise
    f.beforeNextCommit(() => {
      assert.equal(call('stop', { runId: activeRunId }), true)
    })
    await assert.rejects(edit.execute({ action: 'remove', position: 1 }), { name: 'AbortError' })
    return { text: '写入已取消' }
  }, activeRun.resolve)
  await assert.rejects(call('send', { requestId: 'stop-edit', question: '修改指引' }), { name: 'AbortError' })
  assert.deepEqual((await f.reopen()).directorGuideQueue.pending, ['新增队头', '旧条目'])
})

test('停止导演讨论时，已落盘的 Guide 工具返回实际保存结果', async t => {
  const f = await fixture(t)
  const activeRun = Promise.withResolvers()
  const call = f.director(async ({ tools }) => {
    const { id: runId } = await activeRun.promise
    f.afterNextWrite(() => { assert.equal(call('stop', { runId }), true) })
    const result = await tools.find(tool => tool.name === 'set_guide').execute({ action:'append', text:'已保存' })
    assert.equal(result.ok, true)
    return { text:'已保存' }
  }, activeRun.resolve)
  await assert.rejects(call('send', { requestId:'stop-after-write', question:'追加指引' }), { name:'AbortError' })
  assert.deepEqual((await f.reopen()).directorGuideQueue.pending, ['旧条目', '已保存'])
})

test('公开插件 API 不带正文锚点也能追加旧版 Guide 队列并持久化', async t => {
  const f = await fixture(t)
  const initial = await f.reopen()
  assert.equal(Object.hasOwn(initial, 'directorGuideQueue'), false)
  const result = await f.editGuideQueue({ action: 'append', text: '新条目' })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.pending, ['旧条目', '新条目'])
  const saved = await f.reopen()
  assert.deepEqual(saved.directorGuideQueue.pending, result.pending)
  assert.equal(saved._storageRevision, initial._storageRevision + 1)
})

test('公开插件 API 接受当前正文锚点，拒绝只提供一项或任一项过期的锚点', async t => {
  const f = await fixture(t)
  const { turn, textVersion } = await f.readTurnState()
  const result = await f.editGuideQueue({ turn, textVersion, action: 'append', text: '新条目' })
  const saved = await f.reopen()
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(saved.directorGuideQueue.pending, ['旧条目', '新条目'])
  for (const anchor of [
    { turn }, { textVersion },
    { turn: turn + 1, textVersion }, { turn, textVersion: '过期版本' },
    { turn: 0, textVersion: null }
  ]) {
    const rejected = await f.editGuideQueue({ ...anchor, action: 'remove', position: 1 })
    assert.equal(rejected.ok, false)
    assert.match(rejected.error, /剧情已推进/)
  }
  const reopened = await f.reopen()
  assert.deepEqual(reopened.directorGuideQueue, saved.directorGuideQueue)
  assert.equal(reopened._storageRevision, saved._storageRevision)
})

test('公开插件 API 未提供锚点时仍拒绝在 journal 更新前开始生成的编辑', async t => {
  const f = await fixture(t)
  await f.workbench({ action: 'replace', items: ['A', 'B'] })
  const saved = await f.reopen()
  f.beforeNextWrite(f.startGenerating)
  const result = await f.editGuideQueue({ action: 'remove', position: 1 })
  assert.equal(result.ok, false)
  assert.match(result.error, /请等当前正文保存/)
  const reopened = await f.reopen()
  assert.deepEqual(reopened.directorGuideQueue, saved.directorGuideQueue)
  assert.equal(reopened._storageRevision, saved._storageRevision)
})

test('侧边导演读取后、写入前工作台追加 Guide，两边的追加和旧条目都保留', async t => {
  const f = await fixture(t)
  const call = f.director(async ({ tools }) => {
    const tool = name => tools.find(item => item.name === name)
    const before = await tool('get_guide').execute()
    assert.deepEqual(before.pending.map(row => row.text), ['旧条目'])
    // Pause just before entering the journal, after any reads performed by the tool.
    f.beforeNextWrite(() => f.workbench({ action: 'append', text: '工作台' }))
    const result = await tool('set_guide').execute({ action: 'append', items: ['侧边导演'] })
    assert.equal(result.ok, true)
    assert.deepEqual(result.queue.map(row => row.text), ['旧条目', '工作台', '侧边导演'])
    return { text: '已安排' }
  })
  const state = await call('send', { requestId: 'append', question: '追加一条指引' })
  const saved = await f.reopen()
  assert.deepEqual(saved.directorGuideQueue.pending, ['旧条目', '工作台', '侧边导演'])
  assert.deepEqual(state.guideQueue.pending, saved.directorGuideQueue.pending)
  assert.deepEqual(state.turns.at(-1).appliedQueue, saved.directorGuideQueue.pending)
})

async function removeDuringStoryChange(t, changeStory) {
  const f = await fixture(t)
  await f.workbench({ action: 'replace', items: ['A', 'B'] })
  let result, storyRevision
  const call = f.director(async ({ tools }) => {
    const edit = tools.find(tool => tool.name === 'set_guide')
    // Commit the story after the director's check, before the queue update enters the journal.
    f.beforeNextWrite(async () => {
      const saved = await f.updateStory(chat => {
        changeStory(chat)
        return chat
      })
      storyRevision = saved._storageRevision
    })
    result = await edit.execute({ action: 'remove', position: 1 })
    return { text: '已处理' }
  })
  await assert.rejects(call('send', { requestId: 'remove', question: '删除第一条' }), /剧情已推进/)
  const saved = await f.reopen()
  assert.equal(result.ok, false)
  assert.match(result.error, /剧情已推进/)
  assert.equal(saved._storageRevision, storyRevision)
  return inspectGuideQueue(saved)
}

test('侧边导演删除前正文推进并消费 A，过期删除不会误删 B 或增加存档版本', async t => {
  const queue = await removeDuringStoryChange(t, chat => {
    chat.messages.push({ role: 'user', text: '继续' }, { role: 'assistant', turn: 2, text: '下一轮' })
  })
  assert.deepEqual(queue.used, [{ turn: 2, text: 'A' }])
  assert.deepEqual(queue.pending, ['B'])
})

test('侧边导演删除前同一轮正文被改写，过期删除不会改变队列或增加存档版本', async t => {
  const queue = await removeDuringStoryChange(t, chat => {
    chat.messages[0].text = '另一个开场'
  })
  assert.equal(queue.currentTurn, 1)
  assert.deepEqual(queue.used, [])
  assert.deepEqual(queue.pending, ['A', 'B'])
})

test('工作台清空旧版 Guide 后，重新打开侧边导演不会写回旧队列', async t => {
  const f = await fixture(t)
  await f.workbench({ action: 'replace', items: [] })
  const cleared = await f.reopen()
  assert.deepEqual(cleared.directorGuideQueue.pending, [])
  for (let i = 0; i < 2; i++) {
    const state = await f.director()('state')
    assert.deepEqual(state.guideQueue.pending, [])
    assert.deepEqual(state.guideQueue.used, [])
  }
  const saved = await f.reopen()
  assert.deepEqual(saved.directorGuideQueue, cleared.directorGuideQueue)
  assert.equal(saved._storageRevision, cleared._storageRevision)
})

test('侧边导演的插入、修改、删除和替换与工作台共享同一份 Guide 队列', async t => {
  const f = await fixture(t)
  const call = f.director(async ({ tools }) => {
    const edit = tools.find(tool => tool.name === 'set_guide')
    const invalid = await edit.execute({ action: 'remove', position: 2 })
    assert.equal(invalid.ok, false)
    assert.equal(Object.hasOwn(await f.reopen(), 'directorGuideQueue'), false)
    for (const [args, expected] of [
      [{ action: 'insert', position: 1, items: ['先走访'] }, ['先走访', '旧条目']],
      [{ action: 'update', position: 2, text: '再回家' }, ['先走访', '再回家']],
      [{ action: 'remove', position: 1 }, ['再回家']],
      [{ action: 'replace', items: [] }, []]
    ]) {
      const result = await edit.execute(args)
      assert.equal(result.ok, true)
      assert.deepEqual(result.queue.map(row => row.text), expected)
      assert.deepEqual((await f.reopen()).directorGuideQueue.pending, expected)
    }
    return { text: '已清空' }
  })
  const state = await call('send', { requestId: 'edit', question: '调整指引' })
  assert.deepEqual(state.guideQueue.pending, [])
})
