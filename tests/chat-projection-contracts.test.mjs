import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { mergeProjectedHeader } from '../tavern-plugin/lib/domain/chat-reads.js'
import { EFFECT_HEAD_FIELDS } from '../tavern-plugin/lib/domain/chat-writes.js'
import { serverTemplateSyncFields, serverTemplateSyncState } from '../tavern-plugin/lib/domain/server-template-sync.js'
import { taskStateFields } from '../tavern-plugin/lib/domain/task-state-reader.js'

function projectByFields(chat, fields) {
  const result = {}
  for (const field of fields) {
    const parts = String(field).split('.').filter(Boolean)
    let value = chat
    for (const part of parts) value = value?.[part]
    if (value === undefined) continue
    let target = result
    for (const part of parts.slice(0, -1)) target = target[part] ??= {}
    target[parts.at(-1)] = structuredClone(value)
  }
  return result
}

test('cold native specialized projections match warm cached full-chat projections', async t => {
  const root = await mkdtemp(join(tmpdir(), 'projection-parity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const open = () => createChatJournalStore({ dataRoot: root, newConversations: true })
  const warmStore = open()
  const operationId = 'op-settle-1'
  await warmStore.update('c', () => ({
    id: 'c', sessionId: 's', mode: 'story', _storageRevision: 1, updatedAt: 1000,
    cardPath: 'cards/hero.png', cardName: 'Hero', cardContextRevision: 3,
    backgroundConfigVersion: 1, conversationFeaturesVersion: 1, requestMode: 'tavern',
    backgroundModelSelection: { provider: 'p', model: 'm' }, backgroundModelRevision: 2,
    modModels: { director: { provider: 'p', model: 'm2' } },
    backgroundTasks: { variables: true }, disabledWritingSkills: ['skill-a'],
    candidateTabs: true, webSearchEnabled: true, disabledForegroundTools: ['tool-a'],
    statusBarPlacement: 'sidebar', statusSections: [{ id: 'hp' }],
    contextCompaction: { status: 'idle', warning: '' },
    candidates: { messageId: '1', choices: [] },
    candidateAgent: { sessionId: 'bg-cand' },
    taskMailbox: { version: 2, tasks: { t1: { taskId: 't1', status: 'succeeded' } }, latestByKind: { candidate: 't1' } },
    settleStatus: 'pending', settleError: 'retry',
    foregroundError: { turn: 2, requestId: 'req-2', code: 'E_FAIL', message: 'failed' },
    scriptState: { cursor: 4 },
    ledger: { version: 1, summary: 'summary' },
    ledgerTask: { status: 'running', updatedAt: 900 },
    hiddenDshErrorTurns: [1], suppressedDshTurns: [1], replacingDshTurns: [],
    failedRegenerationTarget: null, regeneratedDshTurns: { '1': 2 },
    userInputEdits: { '2': { editedAt: 950 } },
    lastCardSave: { turn: 2, path: 'cards/hero.png', createsCard: false, changed: true },
    tavernHelperLifecycleRevision: 5,
    importHistory: { rescue: false, operationId: 'imp-1' },
    rollbackUndo: {
      version: 1, ready: true, branchId: 'b1', revision: 4, lifecycleRevision: 5, storageRevision: 1, turn: 2,
      foreground: { afterCount: 2, formatVersion: 4, sessionId: 'fg-1' },
      background: [{ sessionId: 'bg-1', formatVersion: 4 }]
    },
    mvu: {
      enabled: true, owner: 'official', runtime: 'magvarupdate',
      openingInitialization: { version: 2, status: 'pending' },
      openingStartVariables: { stat_data: { hp: 100 } }
    },
    regenInProgress: true,
    regenRecovery: {
      targetMessageUid: 'uid-2', unansweredTail: true, storyTurn: 2, temporaryReplacingTurn: 2,
      candidateFrame: { source: { narrativeDamperOutcome: { kind: 'kept' } }, hugePrompt: 'x'.repeat(128) }
    },
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 4, updatedAt: 999,
      operations: {
        [operationId]: { id: operationId, kind: 'agent', role: 'settlement', status: 'running', createdAt: 900 }
      },
      participants: { background: { sessionId: 'bg-1', status: 'ready' } },
      checkpoints: [{ id: 'cp-1' }]
    },
    messages: [
      { role: 'user', turn: 1, text: 'hello' },
      {
        role: 'assistant', turn: 1, text: 'world', sourceText: 'world', swipeId: 1,
        swipes: ['alt-0', 'world'],
        displayRuntime: { frames: [{ id: 'f1' }] },
        mvu: { pending: true, modified: false, diagnostics: [], pendingSubmission: { operations: [] } }
      }
    ]
  }))

  // Warm reads project from cached full chat; cold reads hit native narrow projections.
  const coldStore = open()
  assert.deepEqual(await coldStore.readSessionState('c'), await warmStore.readSessionState('c'))
  assert.deepEqual(await coldStore.readBackgroundConfig('c'), await warmStore.readBackgroundConfig('c'))
  assert.deepEqual(await coldStore.readDisplayRuntimeState('c', 1), await warmStore.readDisplayRuntimeState('c', 1))
  assert.deepEqual(await coldStore.readSceneImageState('c'), await warmStore.readSceneImageState('c'))
  assert.deepEqual(await coldStore.readSettlementCheckpoint('c', 1, operationId), await warmStore.readSettlementCheckpoint('c', 1, operationId))
})

test('session, scene and background projections preserve the saved model set version', async t => {
  const root = await mkdtemp(join(tmpdir(), 'projection-model-set-'))
  const open = () => createChatJournalStore({ dataRoot: root, newConversations: true, conversationFormat: async () => 3 })
  const warm = open(), cold = open()
  t.after(async () => {
    warm.closeAll()
    cold.closeAll()
    await rm(root, { recursive: true, force: true })
  })
  for (const modelSetVersion of [1, 0, undefined]) {
    const id = 'chat-' + modelSetVersion
    await warm.update(id, () => ({
      id, sessionId: id, mode: 'story', _storageRevision: 1, updatedAt: 1,
      backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
      ...(modelSetVersion === undefined ? {} : { modelSetVersion }),
      messages: [{ role: 'assistant', turn: 1, greeting: true, text: 'Opening.' }]
    }))
    const indexedScene = await cold.readSceneImageState(id, { turns: [1] })
    assert.equal(indexedScene.sceneTargets[1].turn, 1)
    await warm.read(id)
    for (const projection of [
      indexedScene,
      await cold.readSessionState(id, { scoped: true }),
      await cold.readSceneImageState(id),
      await cold.readBackgroundConfig(id),
      await warm.readSessionState(id),
      await warm.readSceneImageState(id),
      await warm.readBackgroundConfig(id)
    ]) {
      assert.equal(Object.hasOwn(projection, 'modelSetVersion'), modelSetVersion !== undefined)
      assert.equal(projection.modelSetVersion, modelSetVersion)
    }
  }
})

test('mergeProjectedHeader merges partial dotted containers and replaces whole fields without resurrecting keys', () => {
  const source = {
    id: 'c',
    mvu: {
      enabled: true, owner: 'official', openingStartVariables: { hp: 10 },
      openingInitialization: { status: 'pending', error: 'old' }
    },
    taskMailbox: { version: 1, tasks: { stale: { id: 'stale' }, cur: { id: 'cur' } } },
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 1,
      operations: { oldOp: { id: 'oldOp' } },
      participants: { candidate: { sessionId: 'old' } },
      checkpoints: [{ id: 'cp-1' }]
    },
    messages: [{ role: 'assistant', text: 'keep' }]
  }
  const projection = {
    mvu: { enabled: true, openingInitialization: { status: 'complete' } },
    taskMailbox: { version: 2, tasks: { cur: { id: 'cur' } } },
    timeline: { schemaVersion: 1, branchId: 'b1', revision: 2, operations: {}, participants: {} },
    messages: []
  }
  const merged = mergeProjectedHeader(source, projection, taskStateFields)
  assert.deepEqual(merged.mvu, {
    enabled: true, owner: 'official', openingStartVariables: { hp: 10 },
    openingInitialization: { status: 'complete' }
  })
  assert.deepEqual(merged.taskMailbox, { version: 2, tasks: { cur: { id: 'cur' } } })
  assert.deepEqual(merged.timeline, {
    schemaVersion: 1, branchId: 'b1', revision: 2, operations: {}, participants: {}, checkpoints: [{ id: 'cp-1' }]
  })
  assert.deepEqual(merged.messages, source.messages)

  // When a field list selects both a whole object (`mvu`) and a dotted sub-path (`mvu.enabled`),
  // the whole object replaces wholesale rather than merging stale keys.
  const wholeMerged = mergeProjectedHeader(
    { mvu: { enabled: true, owner: 'official', obsolete: true } },
    { mvu: { enabled: true, owner: 'official' } },
    ['mvu', 'mvu.enabled']
  )
  assert.deepEqual(wholeMerged.mvu, { enabled: true, owner: 'official' })
})

test('EFFECT_HEAD_FIELDS includes serverTemplateSyncFields so template gating matches full Chat', () => {
  for (const field of serverTemplateSyncFields) {
    assert.ok(EFFECT_HEAD_FIELDS.includes(field), `EFFECT_HEAD_FIELDS missing ${field}`)
  }
  const chat = {
    id: 'c', sessionId: 's', mode: 'story', settleStatus: 'done',
    mvu: { enabled: true, owner: 'official', openingInitialization: { version: 2, status: 'pending' } }
  }
  assert.deepEqual(serverTemplateSyncState(projectByFields(chat, EFFECT_HEAD_FIELDS)), serverTemplateSyncState(chat))
})
