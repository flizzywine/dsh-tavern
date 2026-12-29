import { pendingMvuSettlementState } from './chat-session-state.js'
import { createMvuSettlementReconciler } from './mvu-settlement-reconciler.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

// Waiting MVU deliveries (a submission saved, the card runtime not ready yet) resume on
// their own: after each settled turn, when a card runtime becomes ready, and on retries.
// A waiting game with no page in front gets the server runtime started for it.
// `deps` is read on each call; serverScripts may appear after creation.
export function createMvuSettlementResume(deps) {
  const reconciler = createMvuSettlementReconciler({
    list: () => deps.conversationRegistry.list(),
    resolve: async sessionId => {
      const { taskStateReader, backgroundTasks, sessionStateForSession } = deps
      const state = await taskStateReader.forSession(sessionId)
      // Pending delivery may need old message receipts. Idle eligibility does not.
      return state && backgroundTasks.activity(state).phase === 'pending'
        ? sessionStateForSession(sessionId) : state
    },
    shouldResume: function (chat) {
      const { backgroundTasks } = deps
      const pending = pendingMvuSettlementState(chat)
      return Boolean((pending?.hasSubmission || pending?.prepared) && backgroundTasks.activity(chat).phase === 'pending')
    },
    isReady: function (sessionId, chat) {
      if (pendingMvuSettlementState(chat)?.prepared) return true
      const { tavernScriptDispatch, serverScripts, pageInFront } = deps
      const state = tavernScriptDispatch.status(sessionId, Number(chat.tavernHelperLifecycleRevision) || 0)
      // A waiting settlement with no page in front keeps (or starts) the
      // server runtime until it finishes.
      if (serverScripts && !pageInFront(sessionId)) serverScripts.demand(sessionId)
      return state.ready === true || Boolean(state.initializationError)
    },
    resume: chatId => deps.queueSettlement(chatId),
    retryDelayMs: 10000,
    onError: function (error) {
      console.error('dsh-tavern: 接续等待中的 MVU 变量结算失败，将自动重试', str(error && error.message || error))
    }
  })
  // An unreadable save after a settlement: scan every game for waiting MVU work instead.
  const unsubscribeTurnSettled = deps.storyEvents.on('turn-settled', '接续 MVU 结算', ({ latest }) => latest ? reconciler.wake(latest.sessionId) : reconciler.scan())
  // A card runtime that finished starting may now run a waiting delivery.
  const unsubscribeRuntimeReady = deps.tavernScriptDispatch.subscribeSettled(function (sessionId) {
    void reconciler.wake(sessionId)
  })

  return Object.freeze({
    wake: sessionId => reconciler.wake(sessionId),
    scan: (options = {}) => {
      const prefetchedBySession = options?.prefetchedBySession
      return reconciler.scan({
        shouldYield: options?.shouldYield,
        shouldSkip: prefetchedBySession ? row => {
          const state = prefetchedBySession.get(row?.sessionId)
          if (!state || state.timeline?.schemaVersion !== 1) return false
          // 启动扫描已预读出静止对话的头状态：无活跃/待续结算阶段且无待提交 MVU 时无需再读盘唤醒。
          const phase = deps.backgroundTasks.activity(state).phase
          return phase !== 'pending' && phase !== 'running' && !pendingMvuSettlementState(state)?.hasSubmission
        } : undefined
      })
    },
    dispose() { unsubscribeTurnSettled(); unsubscribeRuntimeReady(); reconciler.dispose() }
  })
}
