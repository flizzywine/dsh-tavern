import assert from 'node:assert/strict'
import test from 'node:test'
import { replaceLastRound } from '../tavern-plugin/lib/domain/last-round-replacement.js'
import { appendReplyVersion, switchReplyVersionInChat } from '../tavern-plugin/lib/domain/reply-versions.js'
import { pendingMvuTarget } from '../tavern-plugin/lib/domain/settlement-turn.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'

function makeChat() {
  return {
    id: 'chat-1',
    sessionId: 'session-1',
    mode: 'story',
    cardPath: 'cards/test.json',
    posture: '版本1姿态',
    settleStatus: 'done',
    settleError: null,
    lastSettle: { ts: 100, raw: 'ok-1' },
    candidates: { choices: [{ text: '继续探索' }] },
    messages: [
      { role: 'user', turn: 1, text: '我推开了木门' },
      {
        role: 'assistant',
        turn: 1,
        messageUid: 'msg-1',
        text: '版本1正文',
        sourceText: '版本1正文',
        projectionText: '版本1正文',
        displayText: '版本1正文',
        swipeId: 0,
        swipes: ['版本1正文'],
        variables: [{ stat_data: { hp: 100 } }],
        mvu: { pending: false, modified: true, diagnostics: [], events: [], receipt: { status: 'updated', changes: [{ path: 'hp' }] } },
        narrativeDamper: [{ status: 'allow', tag: 'v1' }]
      }
    ],
    timeline: {
      schemaVersion: 1,
      branchId: 'branch-1',
      revision: 3,
      lastStoryChangeRevision: 2,
      checkpoints: [
        {
          id: 'cp-1',
          operationId: 'op-body-1',
          turn: 1,
          userText: '我推开了木门',
          beforeRevision: 1,
          participants: {
            background: { role: 'background', lifetime: 'chat', sessionId: 'bg-1', boundary: 12, formatVersion: 4 }
          }
        }
      ],
      participants: {
        background: {
          role: 'background',
          lifetime: 'chat',
          sessionId: 'bg-1',
          branchId: 'branch-1',
          syncedRevision: 3,
          boundary: 20,
          formatVersion: 4,
          status: 'current',
          rewindTo: null
        }
      },
      operations: {
        'op-body-1': {
          id: 'op-body-1',
          kind: 'body',
          role: 'body',
          status: 'completed',
          turn: 1,
          committedBranchId: 'branch-1',
          committedRevision: 2,
          background: { phase: 'completed', role: 'settlement', updatedAt: 100 }
        }
      }
    }
  }
}

test('replaceLastRound appends regenerated reply as a new version and preserves prior version state', () => {
  const originalChat = makeChat()
  const replacementRow = {
    role: 'assistant',
    turn: 1,
    text: '版本2正文',
    sourceText: '版本2正文',
    projectionText: '版本2正文',
    displayText: '版本2正文',
    swipeId: 0,
    swipes: ['版本2正文'],
    variables: [{ stat_data: { hp: 85 } }],
    mvu: { pending: true, modified: false, diagnostics: [], events: [] },
    narrativeDamper: [{ status: 'allow', tag: 'v2' }]
  }

  const { chat, assistant } = replaceLastRound({
    originalChat,
    regeneratedChat: structuredClone(originalChat),
    replacement: replacementRow,
    assistantIndex: 1,
    inputIndex: 0,
    guidance: '更紧张一些'
  })

  assert.equal(assistant.swipeId, 1)
  assert.deepEqual(assistant.swipes, ['版本1正文', '版本2正文'])
  assert.deepEqual(assistant.variables, [{ stat_data: { hp: 100 } }, { stat_data: { hp: 85 } }])
  assert.deepEqual(assistant.narrativeDamper, [{ status: 'allow', tag: 'v1' }, { status: 'allow', tag: 'v2' }])
  assert.equal(assistant.replyVersions.length, 2)
  assert.equal(assistant.replyVersions[0].text, '版本1正文')
  assert.equal(assistant.replyVersions[0].chatState.posture, '版本1姿态')
  assert.equal(assistant.replyVersions[0].chatState.settleStatus, 'done')
  assert.equal(assistant.replyVersions[1].guidance, '更紧张一些')
  assert.equal(chat.messages[1].text, '版本2正文')
})

test('appendReplyVersion enforces maxVersions cap and shifts arrays & swipeId cleanly', () => {
  const chat = makeChat()
  let current = chat.messages[1]
  for (let i = 2; i <= 5; i++) {
    const nextRow = {
      role: 'assistant',
      turn: 1,
      text: `版本${i}正文`,
      sourceText: `版本${i}正文`,
      projectionText: `版本${i}正文`,
      swipeId: 0,
      swipes: [`版本${i}正文`],
      variables: [{ stat_data: { hp: 100 - i } }]
    }
    const merged = { ...structuredClone(current), ...structuredClone(nextRow) }
    current = appendReplyVersion({
      originalChat: chat,
      originalAssistant: current,
      replacement: merged,
      regeneratedAssistant: nextRow,
      maxVersions: 3
    })
  }
  assert.deepEqual(current.swipes, ['版本3正文', '版本4正文', '版本5正文'])
  assert.equal(current.swipeId, 2)
  assert.equal(current.replyVersions.length, 3)
  assert.deepEqual(current.variables, [
    { stat_data: { hp: 97 } },
    { stat_data: { hp: 96 } },
    { stat_data: { hp: 95 } }
  ])
})

test('版本达到上限后切回保留版本，重新结算读该版的冻结基线而非结算结果', () => {
  const chat = makeChat()
  const original = chat.messages[1]
  original.swipes.unshift('更早的正文')
  original.variables.unshift({ stat_data: { hp: 120 } })
  original.swipeId = 1
  original.mvuBaseline = { swipeId: 1, variables: { stat_data: { hp: 110 } } }
  const next = { role: 'assistant', text: '新正文', variables: [{ stat_data: { hp: 90 } }] }
  chat.messages[1] = appendReplyVersion({
    originalChat: chat, originalAssistant: original, regeneratedAssistant: next,
    replacement: structuredClone(next), maxVersions: 2
  })
  const row = chat.messages[1]
  assert.deepEqual(row.swipes, ['版本1正文', '新正文'])
  assert.equal(row.mvuBaseline, undefined)
  switchReplyVersionInChat(chat, 1, 0)
  assert.deepEqual(row.variables[0], { stat_data: { hp: 100 } })
  assert.deepEqual(row.mvuBaseline, { swipeId: 0, variables: { stat_data: { hp: 110 } } })
  row.mvu.pending = true
  assert.deepEqual(pendingMvuTarget(chat).variables, { stat_data: { hp: 110 } })
  assert.equal(original.mvuBaseline.swipeId, 1)
})

test('重新生成时孤立的旧版本数据不能占用新正文的索引', () => {
  const chat = makeChat()
  const original = chat.messages[1]
  original.variables.push({ stat_data: { hp: -1 } })
  original.variableEdits = [null, { editedAfterSettlement: true }]
  original.replyVersions = [null, { text: '存档中已不存在的版本' }]
  const next = { role: 'assistant', text: '新正文', variables: [{ stat_data: { hp: 90 } }], mvu: { pending: true } }
  chat.messages[1] = appendReplyVersion({
    originalChat: chat, originalAssistant: original, regeneratedAssistant: next, replacement: structuredClone(next)
  })
  const row = chat.messages[1]
  assert.equal(row.replyVersions.length, 2)
  assert.deepEqual(row.variableEdits, [null, null])
  assert.deepEqual(pendingMvuTarget(chat).variables, { stat_data: { hp: 90 } })
  switchReplyVersionInChat(chat, 1, 0)
  switchReplyVersionInChat(chat, 1, 1)
  assert.equal(row.text, '新正文')
  assert.deepEqual(pendingMvuTarget(chat).variables, { stat_data: { hp: 90 } })
})

test('timeline body.switch-version restores prior version state, rewinds background participant, and preserves scene textVersion', () => {
  const timeline = createStoryTimeline()
  const originalChat = makeChat()
  const v1SceneKey = computeSceneTarget(originalChat, 1).key

  const { chat: afterRegen } = replaceLastRound({
    originalChat,
    regeneratedChat: structuredClone(originalChat),
    replacement: {
      role: 'assistant',
      turn: 1,
      text: '版本2正文',
      sourceText: '版本2正文',
      projectionText: '版本2正文',
      displayText: '版本2正文',
      swipeId: 0,
      swipes: ['版本2正文'],
      variables: [{ stat_data: { hp: 70 } }],
      mvu: { pending: true, modified: false, diagnostics: [], events: [] }
    },
    assistantIndex: 1,
    inputIndex: 0
  })
  afterRegen.posture = '版本2姿态'
  afterRegen.settleStatus = 'running'
  afterRegen.candidates = null
  afterRegen.timeline.operations['op-settle-2'] = {
    id: 'op-settle-2',
    kind: 'agent',
    role: 'settlement',
    status: 'running',
    basedOn: { branchId: 'branch-1', revision: 3 }
  }
  const v2SceneKey = computeSceneTarget(afterRegen, 1).key
  assert.notEqual(v2SceneKey, v1SceneKey)

  // Switch back to version 1 (already settled)
  const backToV1 = timeline.apply({
    chat: afterRegen,
    intent: { kind: 'body.switch-version', swipeId: 0, turn: 1, messageUid: 'msg-1' }
  })
  assert.equal(backToV1.value.status, 'switched')
  assert.equal(backToV1.value.swipeId, 0)
  assert.equal(backToV1.value.needsSettlement, false)
  assert.equal(backToV1.chat.messages[1].text, '版本1正文')
  assert.equal(backToV1.chat.messages[1].swipeId, 0)
  assert.equal(backToV1.chat.messages[1].mvu.pending, false)
  assert.equal(backToV1.chat.posture, '版本1姿态')
  assert.equal(backToV1.chat.settleStatus, 'done')
  assert.deepEqual(backToV1.chat.candidates, { choices: [{ text: '继续探索' }] })
  assert.equal(backToV1.chat.timeline.operations['op-settle-2'].status, 'cancelled')
  assert.equal(backToV1.chat.timeline.participants.background.status, 'needs-rewind')
  assert.equal(backToV1.chat.timeline.participants.background.rewindTo, 12)
  assert.equal(computeSceneTarget(backToV1.chat, 1).key, v1SceneKey)

  // Switch forward to version 2 (was running -> normalized to pending so settlement can resume)
  const backToV2 = timeline.apply({
    chat: backToV1.chat,
    intent: { kind: 'body.switch-version', swipeId: 1, turn: 1, messageUid: 'msg-1' }
  })
  assert.equal(backToV2.value.status, 'switched')
  assert.equal(backToV2.value.swipeId, 1)
  assert.equal(backToV2.value.needsSettlement, true)
  assert.equal(backToV2.chat.messages[1].text, '版本2正文')
  assert.equal(backToV2.chat.posture, '版本2姿态')
  assert.equal(backToV2.chat.settleStatus, 'pending')
  assert.equal(backToV2.chat.timeline.operations['op-body-1'].committedRevision, backToV2.chat.timeline.revision)
  assert.equal(backToV2.chat.timeline.operations['op-body-1'].background.phase, 'pending')
  assert.equal(computeSceneTarget(backToV2.chat, 1).key, v2SceneKey)
})

test('round-history switchReplyVersion cancels active settlement, notifies listeners, and requeues pending settlement', async () => {
  const timeline = createStoryTimeline()
  const originalChat = makeChat()
  let stored = replaceLastRound({
    originalChat,
    regeneratedChat: structuredClone(originalChat),
    replacement: {
      role: 'assistant',
      turn: 1,
      text: '版本2正文',
      sourceText: '版本2正文',
      projectionText: '版本2正文',
      swipeId: 0,
      swipes: ['版本2正文'],
      variables: [{ stat_data: { hp: 60 } }],
      mvu: { pending: true, modified: false, diagnostics: [], events: [] }
    },
    assistantIndex: 1,
    inputIndex: 0
  }).chat
  stored._storageRevision = 5
  stored.settleStatus = 'pending'

  const calls = { cancelled: 0, queued: 0, notified: 0, committed: 0 }
  const history = createRoundHistory({
    chatBackedPlay: true,
    timeline,
    chats: {
      read: async () => structuredClone(stored),
      forSession: async () => structuredClone(stored),
      readCard: async () => ({ name: 'Test' }),
      update: async (_id, mutator) => {
        const next = mutator(structuredClone(stored))
        if (next) {
          next._storageRevision = (stored._storageRevision || 0) + 1
          stored = next
        }
        return structuredClone(stored)
      }
    },
    sessions: {
      get: () => ({ phase: { kind: 'idle' } }),
      getSession: () => null
    },
    scripts: {},
    cancelSettlement: async () => { calls.cancelled++ },
    queueSettlement: async () => { calls.queued++ },
    notifyRegeneration: async () => { calls.notified++ },
    replyCommitted: async () => { calls.committed++ },
    present: async chat => ({ id: chat.id, text: chat.messages.at(-1).text, swipeId: chat.messages.at(-1).swipeId })
  })

  // Switch to settled v1 -> cancels v2 settlement, does not requeue settlement
  const res1 = await history.switchReplyVersion('session-1', { swipeId: 0, turn: 1, messageUid: 'msg-1' })
  assert.equal(res1.text, '版本1正文')
  assert.equal(res1.swipeId, 0)
  assert.equal(res1.switchedVersion.changed, true)
  assert.equal(res1.switchedVersion.count, 2)
  assert.equal(calls.cancelled, 1)
  assert.equal(calls.queued, 0)
  assert.equal(calls.notified, 1)
  assert.equal(calls.committed, 1)

  // Switch back to pending v2 -> requeues settlement
  const res2 = await history.switchReplyVersion('session-1', { swipeId: 1, turn: 1, messageUid: 'msg-1' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(res2.text, '版本2正文')
  assert.equal(res2.swipeId, 1)
  assert.equal(calls.queued, 1)

  // Reject switching when a newer user input already exists after the assistant reply
  stored.messages.push({ role: 'user', turn: 2, text: '下一轮输入' })
  await assert.rejects(
    () => history.switchReplyVersion('session-1', { swipeId: 0 }),
    /只能切换最新一轮正文的版本/
  )
})

test('switchReplyVersionInChat rejects out-of-range swipeId', () => {
  const chat = makeChat()
  assert.throws(() => switchReplyVersionInChat(chat, 1, 2), /目标正文版本不存在/)
})
