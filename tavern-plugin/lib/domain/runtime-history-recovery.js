import {conversationSummaryFields} from './tavern-conversation-registry.js'
import { withConversationReadLane } from './conversation-read-lanes.js'

// 单次启动扫描读取摘要与全部恢复快检所需的窄头字段，避免对每个历史对话重复扫 6 遍 head.json 与 SQLite。
export const RECOVERY_SCAN_FIELDS = Object.freeze([...new Set([
  ...conversationSummaryFields,
  'bypassPlanId',
  'regenInProgress',
  '_storageRevision',
  'backgroundConfigVersion', 'conversationFeaturesVersion', 'backgroundTasks',
  'contextCompaction', 'compaction',
  'settleStatus', 'ledgerTask',
  'mvu.enabled', 'mvu.owner', 'mvu.openingInitialization',
  'candidates', 'regeneratedDshTurns', 'taskMailbox',
  'tavernHelperLifecycleRevision', 'pendingMvuSettlement',
])])

export function scheduleRuntimeHistoryRecovery(index, startedBefore, {
  requestPerformance, recoverRegeneration, chatPersistence, readChat, writeChat,
  presetLibrary, conversationRegistry, foregroundHandoff, candidateTasks, autoCompaction, mvuSettlementReconciler,
  onFinished,
  logger = console,
  delayMs = 1500,
}) {
  let cancelled = false
  const shouldYield = () => (requestPerformance.activeCount?.() ?? 0) > 1
  const isCancelled = () => cancelled
  const start = () => {
    if (cancelled) return
    requestPerformance.run('startup-history', '', () => withConversationReadLane('background', () => recoverRuntimeHistory(index, {
      recoverRegeneration: (id, prefetched) => {
        if (prefetched && prefetched.regenInProgress !== true) return
        return requestPerformance.stage('recovery.regeneration', () => recoverRegeneration(id))
      },
      readSlice: (...args) => requestPerformance.stage('recovery.page-store', () => chatPersistence.readSlice(...args)),
      readChat,
      restoreChat: chat => presetLibrary.restoreChat(chat),
      writeChat,
      syncSummary: async chat => {
        try { await requestPerformance.stage('recovery.registry-sync', () => conversationRegistry.sync(chat, { metadataOnly: true, knownIndex: index })) }
        catch (error) { logger.warn('dsh-tavern: 会话摘要索引同步失败，将在下次启动修复:', String(error?.message || error)) }
      },
      // Work started since startup belongs to this process.
      recoverHandoff: (ids, context) => requestPerformance.stage('recovery.handoff', () => foregroundHandoff.recover(ids, { startedBefore, prefetched: context?.prefetched, shouldYield, isCancelled })),
      recoverCandidates: (ids, context) => requestPerformance.stage('recovery.candidates', () => candidateTasks.recover(ids, { startedBefore, prefetched: context?.prefetched, shouldYield, isCancelled })),
      recoverCompaction: (ids, context) => requestPerformance.stage('recovery.compaction', () => autoCompaction?.recoverOrphaned?.(ids, { startedBefore, prefetched: context?.prefetched, shouldYield, isCancelled })),
      scanSettlement: context => mvuSettlementReconciler.scan({ prefetchedBySession: context?.prefetchedBySession, shouldYield }),
      shouldYield,
      isCancelled,
      logger,
    }))).catch(error => { if (!cancelled) logger.error('dsh-tavern: 后台恢复历史对话失败', error?.message || error) })
      .finally(() => { if (!cancelled) try { onFinished?.() } catch {} })
  }
  const timer = delayMs > 0 ? setTimeout(start, delayMs) : setImmediate(start)
  timer.unref?.()
  return () => {
    cancelled = true
    if (delayMs > 0) clearTimeout(timer)
    else clearImmediate(timer)
  }
}

// Restart republishes sidebar metadata, not a new story observation. Actual
// recovery writes still pass through the normal timeline/observer write ports.
export async function recoverRuntimeHistory(index, {recoverRegeneration,readSlice,readChat,restoreChat,writeChat,syncSummary,recoverHandoff,recoverCandidates,recoverCompaction=async()=>{},scanSettlement,shouldYield=()=>false,isCancelled=()=>false,logger=console}) {
  const active=[]
  const prefetched=new Map()
  const prefetchedBySession=new Map()
  for (const row of index.chats || []) {
    if (isCancelled()) return
    await new Promise(resolve => {
      if (shouldYield()) {
        const t = setTimeout(resolve, 150)
        t.unref?.()
      } else {
        setTimeout(resolve, 4)
      }
    })
    if (isCancelled()) return
    let selected=await readSlice(row.id,[],RECOVERY_SCAN_FIELDS)
    let chat=selected?.chat
    if (!chat) continue
    try {
      const hadRegen = chat.regenInProgress === true
      await recoverRegeneration(row.id, chat)
      if (hadRegen) {
        selected = await readSlice(row.id, [], RECOVERY_SCAN_FIELDS)
        chat = selected?.chat
        if (!chat) continue
      }
    }
    catch (error) { logger.error('dsh-tavern: regeneration recovery failed',row.id,error?.message || error) }
    active.push(row.id)
    try {
      if (String(chat.bypassPlanId || '') !== '') {
        chat=await readChat(row.id)
        if (await restoreChat(chat)) await writeChat(chat)
      }
    } catch (error) { logger.warn('dsh-tavern: preset recovery failed',row.id,error) }
    prefetched.set(row.id, chat)
    if (typeof chat.sessionId === 'string' && chat.sessionId !== '') prefetchedBySession.set(chat.sessionId, chat)
    await syncSummary(chat)
  }
  if (isCancelled()) return
  const context = { prefetched, prefetchedBySession }
  await recoverHandoff(active, context)
  if (isCancelled()) return
  // 若 recoverHandoff 改写了某些对话状态，同步刷新按 sessionId 索引的预取表，避免下游结算扫描读到旧态。
  for (const chat of prefetched.values()) {
    if (typeof chat?.sessionId === 'string' && chat.sessionId !== '') prefetchedBySession.set(chat.sessionId, chat)
  }
  await recoverCandidates(active, context)
  if (isCancelled()) return
  await recoverCompaction(active, context)
  if (isCancelled()) return
  // Durable running operations must be converted before settlement scans them.
  void scanSettlement(context)
}
