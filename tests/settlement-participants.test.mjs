import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { createSettlementRun } from '../tavern-plugin/lib/domain/settlement-run.js'
import { createSettlementParticipants } from '../tavern-plugin/lib/domain/settlement-participants.js'

import { createPluginTaskExecution } from '../tavern-plugin/lib/domain/plugin-task-execution.js'
import { createMusicSettlement } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-music-settlement.js'
import { createAutomaticMusic } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-music-library.js'

async function savedRound(t, { mvu = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'settlement-participants-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const p = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  const timeline = createStoryTimeline()
  const opened = timeline.apply({ chat: { id: 'c', sessionId: 'game-1', mode: 'story', messages: [] }, intent: { kind: 'ensure' } }).chat
  const body = timeline.apply({ chat: opened, intent: { kind: 'body.begin', turn: 1, userText: '开门' } })
  const round = timeline.complete({ chat: body.chat, operationId: body.value.operationId, basedOn: body.value.basedOn,
    outcome: { status: 'success' }, apply(chat) { chat.messages.push({ role: 'user', text: '开门', turn: 1 }, { role: 'assistant', text: '门开了', turn: 1, ...(mvu ? { mvu: { pending: true } } : {}) }) } }).chat
  await p.write(round)
  const coordinator = createBackgroundTaskCoordinator({ timeline, store: {
    readChat: p.read, writeChat: p.write, readState: p.readSessionState, readSlice: p.readSlice,
    updateChat: p.update, patchChat: p.patch
  } })
  return { p, coordinator }
}

test('a no-MVU round commits before the automatic music task and does not wait for audio', async t => {
  const { p, coordinator } = await savedRound(t, { mvu: false })
  const { promise: audio, resolve: deliver } = Promise.withResolvers()
  const manifest = { assets: [], blobs: {} }
  const generate = createAutomaticMusic({
    library: () => ({ cardAutomaticPack: async () => ({ packId: 'music' }), getPackSnapshot: async () => ({ manifest }),
      async patchPack({ patch }) { Object.assign(manifest, patch) } }),
    generation: () => ({ available: async () => true, generate: () => audio }),
    store: { readJson: async () => null, updateJson: async (_path, update) => update(null) },
  })
  let completion, decisions = 0
  const owner = 'dsh-tavern-stage', game = { gameId: 'game-1', sessionId: 'game-1', chatId: 'c', turn: 1, key: 'turn-1' }
  const task = createMusicSettlement({
    view: async () => ({ cardPath: 'cards/a.json', level: 'balanced', music: [], current: null, usage: () => ({ starts: 0 }) }),
    async request(input) { const result = await generate(input); completion = result.completion; return result },
  })
  const errors = []
  const pluginApi = createPluginTaskExecution({
    settlementTasks: new Map([[owner + ':' + task.name, { ...task, owner }]]), manualTasks: new Map(),
    readLatestSettledTurn: async () => (await p.read('c')).settleStatus === 'done' ? game : null,
    requireGame: async () => game, currentKey: async () => game.key,
    snapshotOf: async () => ({ ...game, textVersion: game.key }),
    choicesFor: async () => ({ disabled: new Set(), disabledTasks: new Set() }),
    reservedToolNames: new Set(), recordError: (...args) => errors.push(args),
    async runTask({ owner: caller, tools, call }) {
      decisions++
      assert.equal(caller, owner)
      const saved = await p.read('c')
      assert.equal(saved.settleStatus, 'done')
      assert.equal(saved.messages[1].text, '门开了')
      const result = JSON.parse(await call(tools[0].name, { reason: 'missing', name: '山风', mood: '宁静', style: '器乐', tone: '古风',
        directorNote: '山间行路时用', keywords: ['山风'], suitableTracks: [] }))
      assert.equal(result.status, 'generating')
      return { text: '' }
    },
  })
  const run = createSettlementRun({
    backgroundTasks: coordinator, taskStateReader: { read: p.readSessionState }, chatPersistence: { readWindow: async () => null },
    readChat: p.read, readChatCard: async () => ({}), worldBookScanDepth: async () => 2,
    mvuSettlementEngine: { target: () => null, completion: () => ({ stateChanged: false, apply() {} }) },
    pluginSettlementProgress: { begin() {} }, pluginApi,
  })
  await run.runCycle('c')
  assert.deepEqual(errors, [])
  assert.equal(decisions, 1)
  assert.equal(manifest.assets.length, 0)
  deliver({ bytes: Buffer.from('audio'), mimeType: 'audio/mpeg' })
  assert.equal((await completion).assetId, manifest.assets[0].id)
})

function mvuEngine() {
  return {
    settings: () => ({ posture: false }), target: () => ({ messageId: 1, swipeId: 0 }), runs: () => true,
    run: async () => ({ text: '', posture: '', mvuResult: { receipt: { status: 'updated' } } }),
    completion: ({ mvuTarget }) => ({
      messageIndices: [mvuTarget.messageId], stateChanged: true,
      apply(draft) { draft.messages[mvuTarget.messageId].mvu = { pending: false } }
    }),
    recordFailure() { return true }
  }
}

test('a participant adds to the settlement commit and hears the saved chat', async t => {
  const { p, coordinator } = await savedRound(t)
  const participants = createSettlementParticipants()
  let heard = null
  participants.register('stage', {
    capture: (snapshot, target, result) => {
      assert.equal(target.messageId, 1)
      assert.equal(result.receipt.status, 'updated')
      return draft => { draft.messages[target.messageId].stageItems = { status: 'final' } }
    },
    settled: (snapshot, chat, target) => { heard = chat.messages[target.messageId] }
  })
  const run = createSettlementRun({
    backgroundTasks: coordinator, chatPersistence: { readWindow: async () => null },
    readChat: id => p.read(id), readChatCard: async () => ({}), worldBookScanDepth: async () => 2,
    mvuSettlementEngine: mvuEngine(), settlementParticipants: participants
  })
  await run.runSettlement('c')
  const saved = await p.read('c')
  assert.equal(saved.settleStatus, 'done')
  assert.deepEqual(saved.messages[1].mvu, { pending: false })
  assert.deepEqual(saved.messages[1].stageItems, { status: 'final' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(heard?.stageItems, { status: 'final' })
})

test('a failing participant is reported and the settlement commits as the core made it', async t => {
  const { p, coordinator } = await savedRound(t)
  const reports = []
  const participants = createSettlementParticipants({ warn: report => reports.push(report.owner + ':' + report.phase) })
  participants.register('broken-capture', { capture: () => { throw new Error('capture') } })
  participants.register('broken-apply', { capture: () => () => { throw new Error('apply') }, settled: () => { throw new Error('settled') } })
  const run = createSettlementRun({
    backgroundTasks: coordinator, chatPersistence: { readWindow: async () => null },
    readChat: id => p.read(id), readChatCard: async () => ({}), worldBookScanDepth: async () => 2,
    mvuSettlementEngine: mvuEngine(), settlementParticipants: participants
  })
  await run.runSettlement('c')
  const saved = await p.read('c')
  assert.equal(saved.settleStatus, 'done')
  assert.deepEqual(saved.messages[1].mvu, { pending: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reports.sort(), ['broken-apply:capture', 'broken-apply:settled', 'broken-capture:capture'])
})
