import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recoverRuntimeHistory, scheduleRuntimeHistoryRecovery, RECOVERY_SCAN_FIELDS} from '../tavern-plugin/lib/domain/runtime-history-recovery.js'
import {createChatJournalStore} from '../tavern-plugin/lib/domain/chat-journal-store.js'
import {createTavernConversationRegistry} from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'
import {withConversationReadLane} from '../tavern-plugin/lib/domain/conversation-read-lanes.js'
import {createForegroundHandoff} from '../tavern-plugin/lib/domain/foreground-handoff.js'
import {createBackgroundTaskCoordinator} from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import {createStoryTimeline} from '../tavern-plugin/lib/domain/story-timeline.js'
import {createCandidateTasks} from '../tavern-plugin/lib/domain/candidate-tasks.js'
import {createAutoCompaction} from '../tavern-plugin/lib/domain/auto-compaction.js'
import {createMvuSettlementResume} from '../tavern-plugin/lib/domain/mvu-settlement-resume.js'
import {createMaintenanceHandlers} from '../tavern-plugin/lib/rpc/maintenance.js'

function ports(overrides={}) {
  return {recoverRegeneration:async()=>{},readSlice:async()=>undefined,readChat:()=>assert.fail('unexpected full history read'),
    restoreChat:()=>assert.fail('unexpected preset restoration'),writeChat:()=>assert.fail('unexpected history write'),
    syncSummary:async()=>{},recoverHandoff:async()=>{},recoverCandidates:async()=>{},scanSettlement:()=>{},...overrides}
}

test('startup summary reads no history payload and publishes exactly the full Chat summary',async t=>{
  const root=await mkdtemp(join(tmpdir(),'startup-summary-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createChatJournalStore({dataRoot:root,newConversations:true})
  const chat=await store.update('a',()=>({id:'a',sessionId:'s',cardPath:'cards/a.json',cardName:'A',title:'Game',mode:'story',
    createdAt:100,updatedAt:200,lastOpenedAt:150,backgroundHistoryIds:['old'],candidateAgent:{sessionId:'stale'},
    timeline:{participants:{background:{sessionId:'current'}},checkpoints:[{participants:{background:{sessionId:'historic'}}}],
      operations:{old:{kind:'agent',role:'settlement',status:'completed',startedSessionId:'settlement-history'}}},
    foregroundFrames:{large:'frame'.repeat(100000)},messages:[{role:'assistant',text:'body'.repeat(100000),turn:1}],_storageRevision:1}))
  const io=[],cold=createChatJournalStore({dataRoot:root,onNativeIO:event=>io.push(event)})
  const summaries=[],order=[]
  function registry() {
    let index={chats:[]}
    return {value:()=>index,registry:createTavernConversationRegistry({store:{readLinks:async()=>({}),updateLinks:async()=>{},
      readIndex:async()=>index,updateIndex:async fn=>{index=await fn(index)||index},readChat:async()=>chat,writeChat:async()=>{},removeChat:async()=>{}}})}
  }
  const full=registry(),selected=registry()
  await full.registry.sync(chat)
  // The row exists before restart; recovery republishes its metadata and keeps the stored preview (index.js passes metadataOnly).
  await selected.registry.sync(chat)
  await recoverRuntimeHistory({chats:[{id:'a'}]},ports({
    readSlice:cold.readSlice,recoverRegeneration:async()=>order.push('regeneration'),
    syncSummary:async value=>{summaries.push(value); await selected.registry.sync(value,{metadataOnly:true})},
    recoverHandoff:async ids=>{assert.deepEqual(ids,['a']);order.push('handoff')},
    recoverCandidates:async ids=>{assert.deepEqual(ids,['a']);order.push('candidates')},scanSettlement:()=>order.push('settlement')
  }))
  assert.deepEqual(selected.value(),full.value())
  assert.ok(io.some(event=>event.kind==='read'))
  assert.ok(selected.value().chats[0].backgroundHistoryIds.includes('historic'))
  assert.ok(selected.value().chats[0].backgroundHistoryIds.includes('settlement-history'))
  assert.deepEqual(summaries[0].messages,[])
  assert.deepEqual(summaries[0].timeline,chat.timeline)
  assert.ok(io.every(event=>event.bytes<65536),'no historical bodies or foreground frames are decoded')
  assert.deepEqual(order,['regeneration','handoff','candidates','settlement'])
  assert.deepEqual(await cold.read('a'),chat)
})

test('retired preset restoration still owns a full writable Chat and missing chats are omitted',async()=>{
  const full={id:'a',bypassPlanId:'retired',messages:[{role:'assistant',text:'original'}]},written=[],synced=[]
  await recoverRuntimeHistory({chats:[{id:'a'},{id:'deleted'}]},ports({
    readSlice:async id=>id==='a'?{chat:{id,bypassPlanId:'retired',messages:[]}}:undefined,
    readChat:async()=>full,restoreChat:async chat=>{assert.equal(chat,full);chat.bypassPlanId='';return true},
    writeChat:async chat=>written.push(chat),syncSummary:async chat=>synced.push(chat),
    recoverHandoff:async ids=>assert.deepEqual(ids,['a']),recoverCandidates:async ids=>assert.deepEqual(ids,['a'])
  }))
  assert.deepEqual(written,[full]);assert.deepEqual(synced,[full])
})

test('startup recovery in background lane reads Format 3 header once with bounded blocks and skips idle write locks', async t => {
  const root = await mkdtemp(join(tmpdir(), 'startup-perf-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root, newConversations: true, format: 3 })
  const idleChat = await writer.update('idle-1', () => ({
    id: 'idle-1', sessionId: 'sess-idle-1', cardPath: 'cards/hero.json', cardName: 'Hero', title: 'Idle Save', mode: 'story',
    requestMode: 'tavern', createdAt: 100, updatedAt: 200, lastOpenedAt: 150, _storageRevision: 1,
    regenInProgress: false, settleStatus: 'done', backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
    backgroundTasks: { variables: true }, contextCompaction: { status: 'idle', operation: null },
    mvu: { enabled: true, owner: 'official', openingInitialization: { status: 'completed' } },
    taskMailbox: { version: 1, tasks: {}, latestByKind: {} },
    timeline: {
      schemaVersion: 1, branchId: 'b1', revision: 3, lastStoryChangeRevision: 3, updatedAt: 200,
      participants: { background: { sessionId: 'bg-1', status: 'ready' } },
      operations: { op1: { id: 'op1', kind: 'body', status: 'completed', turn: 1, background: { phase: 'done' } } },
      checkpoints: [{ id: 'cp-1', participants: { background: { sessionId: 'bg-1' } } }]
    },
    messages: [{ role: 'assistant', text: 'story body '.repeat(500), turn: 1 }]
  }))
  const activeChat = await writer.update('active-1', () => ({
    id: 'active-1', sessionId: 'sess-active-1', cardPath: 'cards/hero.json', cardName: 'Hero', title: 'Active Save', mode: 'story',
    requestMode: 'tavern', createdAt: 100, updatedAt: 250, lastOpenedAt: 240, _storageRevision: 1,
    regenInProgress: true, settleStatus: 'done',
    contextCompaction: { status: 'running', operation: { id: 'cmp-1', status: 'running', startedAt: 50 } },
    timeline: {
      schemaVersion: 1, branchId: 'b2', revision: 1, lastStoryChangeRevision: 1, updatedAt: 250,
      participants: {}, operations: {}, checkpoints: []
    },
    messages: [{ role: 'assistant', text: 'active body', turn: 1 }]
  }))

  const blockReads = new Map()
  const cold = createChatJournalStore({
    dataRoot: root,
    format: 3,
    onNativeIO: event => {
      if (event.kind === 'read' && event.chatId) {
        blockReads.set(event.chatId, (blockReads.get(event.chatId) || 0) + 1)
      }
    }
  })

  let index = { chats: [] }
  let indexWriteLocks = 0
  const registry = createTavernConversationRegistry({
    store: {
      readLinks: async () => ({ 'sess-idle-1': 'idle-1', 'sess-active-1': 'active-1' }),
      updateLinks: async () => {},
      readIndex: async () => index,
      updateIndex: async fn => {
        indexWriteLocks += 1
        const next = await fn(index)
        if (next) index = next
        return index
      },
      readChat: cold.read,
      writeChat: async () => {},
      removeChat: async () => {}
    }
  })
  await registry.sync(idleChat)
  await registry.sync(activeChat)
  indexWriteLocks = 0

  const regenCalls = [], extraStateReads = [], compactionMetaReads = [], wakeReads = []
  const timeline = createStoryTimeline()
  const backgroundTasks = createBackgroundTaskCoordinator({
    store: {
      readChat: async id => { extraStateReads.push('bg.readChat:' + id); return cold.read(id) },
      writeChat: async () => {},
      updateChat: async () => {},
      readState: async id => { extraStateReads.push('bg.readState:' + id); return cold.readSessionState(id) },
      readRecoveryState: async id => { extraStateReads.push('bg.readRecovery:' + id); return (await cold.readSlice(id, [], RECOVERY_SCAN_FIELDS))?.chat }
    },
    timeline
  })
  const foregroundHandoff = createForegroundHandoff({
    turns: { finalize: async () => {}, discard: async () => {} },
    queueBackground: async () => {},
    store: {
      chatForSession: async () => undefined,
      readChat: async id => { extraStateReads.push('handoff.readChat:' + id); return cold.read(id) },
      readState: async id => { extraStateReads.push('handoff.readState:' + id); return (await cold.readSlice(id, [], RECOVERY_SCAN_FIELDS))?.chat }
    },
    tasks: backgroundTasks
  })
  const candidateTasks = createCandidateTasks({
    chats: {
      read: async id => { extraStateReads.push('cand.read:' + id); return cold.read(id) },
      write: async () => {},
      readState: async id => { extraStateReads.push('cand.readState:' + id); return (await cold.readSlice(id, [], RECOVERY_SCAN_FIELDS))?.chat }
    },
    generator: {},
    backgroundTasks,
    sessions: { runtimeGeneration: () => 1, isLive: () => false, projectionRevision: () => 1 }
  })
  const autoCompaction = createAutoCompaction({
    policy: async () => ({ mode: 'manual' }),
    readMetadataById: async id => { compactionMetaReads.push(id); return (await cold.readSlice(id, [], ['id', 'sessionId', 'mode', 'contextCompaction', 'compaction']))?.chat },
    updateChat: async () => {},
    compact: async () => ({})
  })
  const mvuResume = createMvuSettlementResume({
    conversationRegistry: registry,
    taskStateReader: { forSession: async sid => { wakeReads.push(sid); return undefined } },
    sessionStateForSession: async sid => { wakeReads.push('full:' + sid); return undefined },
    backgroundTasks,
    tavernScriptDispatch: { status: () => ({ ready: false }), subscribeSettled: () => () => {} },
    pageInFront: () => false,
    queueSettlement: async () => {},
    storyEvents: { on: () => () => {} }
  })
  t.after(() => mvuResume.dispose())

  let finished
  const done = new Promise(resolve => { finished = resolve })
  const requestPerformance = {
    run: (_m, _id, fn) => fn(),
    stage: (_name, fn) => fn(),
    activeCount: () => 1
  }
  const cancel = scheduleRuntimeHistoryRecovery(index, 1000, {
    requestPerformance,
    recoverRegeneration: async id => { regenCalls.push(id) },
    chatPersistence: cold,
    readChat: cold.read,
    writeChat: async () => {},
    presetLibrary: { restoreChat: async () => false },
    conversationRegistry: registry,
    foregroundHandoff,
    candidateTasks,
    autoCompaction,
    mvuSettlementReconciler: mvuResume,
    onFinished: finished,
    delayMs: 0
  })
  t.after(cancel)
  await done
  await new Promise(resolve => setTimeout(resolve, 20))

  // 静止对话不触发重生成、不重复读盘、不拿 index 写锁、不触发 MVU 唤醒读盘
  assert.deepEqual(regenCalls, ['active-1'])
  assert.equal(indexWriteLocks, 0, 'unchanged summaries must not acquire index write lock')
  assert.deepEqual(extraStateReads, [], 'prefetched recovery states avoid redundant per-chat disk reads')
  assert.deepEqual(compactionMetaReads, ['active-1'], 'only running compaction reads fresh metadata')
  assert.deepEqual(wakeReads, [], 'idle conversations are skipped by startup settlement scan')
  // background lane 下单次读 RECOVERY_SCAN_FIELDS（30+ 字段）经块去重后仅读少量 block（远低于字段数）
  const idleBlocks = blockReads.get('idle-1') || 0
  assert.ok(idleBlocks > 0 && idleBlocks <= 20, `expected <= 20 block reads for idle chat, got ${idleBlocks}`)

  // 验证 background lane 单独调用 readSlice 也保持极少块读
  blockReads.clear()
  await withConversationReadLane('background', () => cold.readSlice('idle-1', [], RECOVERY_SCAN_FIELDS))
  assert.ok((blockReads.get('idle-1') || 0) <= 20, `expected <= 20 block reads in background lane, got ${blockReads.get('idle-1')}`)
})

test('getLatestRequestContext uses narrow chatHeaderForSession instead of full sessionStateForSession', async () => {
  const headerCalls = []
  let fullStateCalls = 0
  const handlers = createMaintenanceHandlers({
    TAVERN_PACKAGE_VERSION: '3.7.0',
    agentRegistry: { get: () => null },
    backgroundAgentRunner: { requestContext: () => null },
    chatHeaderForSession: async (sessionId, fields) => {
      headerCalls.push({ sessionId, fields })
      return { id: 'chat-1', modelSetVersion: 1, backgroundModelSelection: { provider: 'p', model: 'm' } }
    },
    sessionStateForSession: async () => {
      fullStateCalls += 1
      return { id: 'chat-1' }
    },
    sessionStore: { get: () => null },
    modelRequestLog: {
      latestForSession: async () => ({ id: 'req-1', unchanged: true }),
      list: async () => [],
      recentSeries: async () => []
    },
    str: v => typeof v === 'string' ? v : (v == null ? '' : String(v))
  })
  const res = await handlers.getLatestRequestContext({ sessionId: 'sess-1', knownId: 'req-1' })
  assert.deepEqual(res, { record: { id: 'req-1', unchanged: true } })
  assert.equal(fullStateCalls, 0, 'must not call full sessionStateForSession')
  assert.equal(headerCalls.length, 1)
  assert.deepEqual(headerCalls[0].fields, ['id', 'mode', 'modelSetVersion', 'backgroundModelRevision', 'backgroundModelSelection', 'timeline.participants.background.sessionId'])
})

test('getLatestRequestContext supports summaryOnly and hasMeta unchanged fast paths', async () => {
  let listCalls = 0
  let seriesCalls = 0
  const latestCalls = []
  const handlers = createMaintenanceHandlers({
    TAVERN_PACKAGE_VERSION: '3.7.0',
    agentRegistry: { get: () => null },
    backgroundAgentRunner: { requestContext: () => null },
    chatHeaderForSession: async () => ({ id: 'chat-1' }),
    sessionStateForSession: async () => { throw new Error('must not read full state') },
    sessionStore: { get: () => null },
    modelRequestLog: {
      latestForSession: async (_sid, knownId, _chatId, opts) => {
        latestCalls.push({ knownId, opts })
        if (knownId === 'req-1') return { id: 'req-1', unchanged: true }
        return { id: 'req-1', status: 'completed', summaryOnly: opts?.summaryOnly === true, usage: { inputTokens: 100 } }
      },
      list: async () => { listCalls += 1; return [] },
      recentSeries: async () => { seriesCalls += 1; return [] }
    },
    str: v => typeof v === 'string' ? v : (v == null ? '' : String(v))
  })
  const summaryRes = await handlers.getLatestRequestContext({ sessionId: 'sess-1', includeMeta: true, summaryOnly: true })
  assert.equal(summaryRes.record.summaryOnly, true)
  assert.equal(summaryRes.meta.summaryOnly, true)
  assert.equal(listCalls, 0, 'summaryOnly must not call modelRequestLog.list')
  assert.equal(seriesCalls, 0, 'summaryOnly must not call modelRequestLog.recentSeries')

  const unchangedRes = await handlers.getLatestRequestContext({ sessionId: 'sess-1', knownId: 'req-1', includeMeta: true, hasMeta: true })
  assert.deepEqual(unchangedRes, { record: { id: 'req-1', unchanged: true } })
  assert.equal(listCalls, 0, 'unchanged + hasMeta must skip meta rebuild')
  assert.equal(seriesCalls, 0, 'unchanged + hasMeta must skip recentSeries')
  const freshMeta = await handlers.getLatestRequestContext({ sessionId: 'sess-1', knownId: 'req-1', includeMeta: true, hasMeta: false })
  assert.equal(freshMeta.record.unchanged, true)
  assert.equal(freshMeta.meta?.compactionEnabled, true, 'hasMeta=false still returns fresh availability meta')
})
