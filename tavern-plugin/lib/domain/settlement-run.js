import { runPipelineStages, withSettlementTools } from './background-pipeline.js'
import { settlementTurn } from './chat-session-state.js'
import { producerSource } from './message-source.js'
import { promptSection } from './prompt-section.js'
import { projectAgentMessageText } from './runtime-content-projection.js'
import { createSettlementProgressGuard } from './settlement-progress-guard.js'
import { readSettlementInput } from './settlement-input.js'
import { openingSettlementContext } from './settlement-turn.js'
import { checkBackgroundTaskMinChars, latestAssistantReply } from './background-task-min-chars.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

// A settlement without an MVU floor writes only the settlement status and last run.
// Naming them lets the commit patch the header without materializing every floor.
const SETTLEMENT_HEADER_FIELDS = Object.freeze(['settleStatus', 'settleError', 'lastSettle'])

// One turn's background work (Wiki「设计：background-task-pipeline」): plugin tasks before,
// the main settlement with plugin tasks alongside, plugin tasks after, then "turn settled".
// The main settlement runs MVU or standalone plugin tools, then commits;
// a stale commit runs again, a failure is recorded. Manual plugin tasks run here too.
// `deps` is read on each call, so a test may swap a service after creation.
export function createSettlementRun(deps) {
  const skippedMinCharsChats = new Set()

  async function readLatestAssistant(chatId) {
    const { chatPersistence, readChat } = deps
    if (typeof chatPersistence?.readSlice === 'function') {
      const head = await chatPersistence.readSlice(chatId, [], ['id']).catch(() => null)
      const count = Number(head?.messageCount)
      if (Number.isSafeInteger(count) && count > 0) {
        const from = Math.max(0, count - 4)
        const indices = []
        for (let index = from; index < count; index++) indices.push(index)
        const slice = await chatPersistence.readSlice(chatId, indices, ['id']).catch(() => null)
        return latestAssistantReply(slice?.chat)
      }
      if (head) return null
    }
    if (typeof readChat === 'function') return latestAssistantReply(await readChat(chatId).catch(() => null))
    return null
  }

  async function minCharsGateForReply(reply) {
    if (typeof deps.readTavernSettings !== 'function' || !reply) return { allowed: true }
    if (reply.greeting === true || reply.mvu?.variableRetry === true) return { allowed: true }
    const settings = await deps.readTavernSettings()
    return checkBackgroundTaskMinChars(settings, reply)
  }

  async function runSettlement(chatId, signal, setOperation) {
    const { backgroundTasks, chatPersistence, mvuSettlementEngine, readChat, readChatCard, worldBookScanDepth } = deps
    const retryStale = createSettlementProgressGuard({ backgroundTasks, onStopped: ({ operationId, error }) => {
      console.error('dsh-tavern: 结算连续三次未能提交且剧情状态未前进，已停止，可重新结算', chatId, operationId, str(error?.message || error || '提交已过期'))
    } })
    while (true) {
      signal?.throwIfAborted()
      let snapshot = await readSettlementInput(chatId, {readWindow:chatPersistence.readWindow,readChat,scanDepth:worldBookScanDepth})
      signal?.throwIfAborted()
      if (snapshot === undefined) return
      const taskRun = await backgroundTasks.begin(snapshot, 'settlement', { reuseSnapshot: true, queue: true, signal })
      snapshot = taskRun.chat
      const trace = { sessionId: str(taskRun.participantRequest.sessionId), boundary: null }
      setOperation?.(taskRun.operationId)
      try {
        signal?.throwIfAborted()
        if (deps.pluginApi?.hostBehavior && !(await deps.pluginApi.hostBehavior.forGame(snapshot.sessionId)).backgroundAgents) {
          const completed = await taskRun.commit({ stateChanged: false, headerFields: SETTLEMENT_HEADER_FIELDS,
            apply(draft) {
              draft.settleStatus = 'done'; draft.settleError = null
              draft.lastSettle = { ts: Date.now(), raw: '', skipped: 'plugin-host-behavior' }
            } })
          if (completed.status === 'stale') continue
          return
        }
        const mvuTargetForGate = mvuSettlementEngine.target(snapshot)
        const gateReply = mvuTargetForGate?.message || latestAssistantReply(snapshot)
        const minCharsGate = await minCharsGateForReply(gateReply)
        signal?.throwIfAborted()
        if (!minCharsGate.allowed) {
          const reason = `本轮正文字数（${minCharsGate.chars}）未超过后台任务最小字数限制（${minCharsGate.minChars}），已跳过后台任务`
          const completed = await taskRun.commit({
            ...(mvuTargetForGate ? { messageIndices: [mvuTargetForGate.messageId] } : { headerFields: SETTLEMENT_HEADER_FIELDS }),
            stateChanged: false,
            apply(draft) {
              if (mvuTargetForGate) {
                const target = draft.messages[mvuTargetForGate.messageId]
                if (target && target.role === 'assistant' && Math.max(0, Number(target.swipeId) || 0) === mvuTargetForGate.swipeId) {
                  target.mvu = { pending: false, modified: false, diagnostics: [{ message: reason }], events: [] }
                }
              }
              draft.settleStatus = 'done'
              draft.settleError = null
              draft.lastSettle = { ts: Date.now(), raw: '', skipped: 'min-chars', chars: minCharsGate.chars, minChars: minCharsGate.minChars }
            }
          })
          if (completed.status === 'stale') continue
          skippedMinCharsChats.add(chatId)
          console.log('dsh-tavern:', reason, chatId)
          return
        }
        const card = await readChatCard(snapshot)
        signal?.throwIfAborted()
        const engine = await withSettlementTools(snapshot, signal, () => runSettlementEngine({ snapshot, taskRun, card, signal, trace }))
        if (engine.deferred) return
        const { text, mvuResult, mvuTarget } = engine
        signal?.throwIfAborted()
        const mvuCompletion = mvuSettlementEngine.completion({ mvuTarget, mvuResult })
        const completion = {
          ...(mvuCompletion.messageIndices ? { messageIndices: mvuCompletion.messageIndices } : { headerFields: SETTLEMENT_HEADER_FIELDS }),
          stateChanged: mvuCompletion.stateChanged,
          participant: taskRun.participant({ sessionId: trace.sessionId, boundary: trace.boundary }),
          apply(draft, scope) {
            mvuCompletion.apply(draft, scope)
            draft.settleStatus = 'done'
            draft.settleError = null
            draft.lastSettle = { ts: Date.now(), raw: text.slice(0, 200) }
          }
        }
        if (deps.settlementParticipants) {
          const participate = await deps.settlementParticipants.capture(snapshot, mvuTarget, mvuResult)
          const apply = completion.apply
          completion.apply = (draft, ...args) => { apply(draft, ...args); participate(draft) }
        }
        const completed = await taskRun.commit(completion)
        if (completed.status === 'missing') return
        if (completed.status === 'stale') {
          signal?.throwIfAborted()
          if (await retryStale(completed.chat)) continue
          return
        }
        if (mvuTarget) deps.settlementParticipants?.settled(snapshot, completed.chat, mvuTarget, mvuResult)
        deps.settlementParticipants?.toolsFinished(snapshot, signal, { committed: true })
        console.log('dsh-tavern: 结算完成', chatId)
        return
      } catch (err) {
        if (signal?.aborted) return
        const failedSessionId = str(err && err.traceSessionId)
        if (failedSessionId && failedSessionId !== trace.sessionId) {
          trace.sessionId = failedSessionId
          trace.boundary = null
        }
        if (trace.boundary === null && Number.isSafeInteger(err && err.traceBoundary)) trace.boundary = err.traceBoundary
        const message = str(err && err.message || err) || '后台结算失败'
        const failed = await taskRun.commit({
          status: 'failed',
          stateChanged: false,
          participant: taskRun.participant({ sessionId: trace.sessionId, boundary: trace.boundary }),
          apply(draft) {
            // Close the delivery and the public settlement status in the same CAS
            // that records the round's settledRevision. A second whole-Chat write
            // would leave that revision pointing at a still-pending snapshot.
            mvuSettlementEngine.recordFailure(draft, err, message)
            draft.settleStatus = 'failed'
            draft.settleError = message
          }
        })
        if (failed.status === 'missing') return
        if (failed.status === 'stale') {
          signal?.throwIfAborted()
          console.warn('dsh-tavern: 结算失败结果已过期', chatId, str(err?.message || err))
          if (await retryStale(failed.chat, err)) continue
          return
        }
        deps.settlementParticipants?.toolsFinished(snapshot, signal)
        console.error('dsh-tavern: 结算失败', chatId, str(err && err.message || err))
        return
      } finally { setOperation?.(null) }
    }
  }
  // `trace` carries the background session the run used, also when it throws.
  async function runSettlementEngine({ snapshot, taskRun, card, signal, trace }) {
    const { mvuSettlementEngine } = deps
    const mvuTarget = mvuSettlementEngine.target(snapshot)
    if (mvuTarget) {
      const backgroundTasksSettings = mvuSettlementEngine.settings(snapshot)
      const settled = await mvuSettlementEngine.run({ snapshot, taskRun, card, signal, trace, backgroundTasksSettings, mvuTarget })
      if (settled.deferred) return settled
      return { text: settled.text, mvuResult: settled.mvuResult, mvuTarget }
    }
    const text = await runStandaloneSettlementItems({ snapshot, taskRun, signal, trace })
    return { text, mvuResult: null, mvuTarget }
  }

  // Without an MVU run, plugin tools such as automatic backgrounds may still need this turn.
  async function runStandaloneSettlementItems({ snapshot, taskRun, signal, trace }) {
    const { settlementItems, backgroundModelSelection, backgroundAgentRunner, pluginApi } = deps
    const turn = settlementTurn(snapshot)
    if (!await settlementItems?.wanted({ gameId: snapshot.sessionId, turn })) return ''
    const selection = backgroundModelSelection(snapshot)
    if (selection === null) throw new Error('没有可用的模型配置，请先在当前会话的模型选择器中选择模型')
    const messages = snapshot.messages || []
    const latest = messages.filter(message => message?.role === 'user' || message?.role === 'assistant').slice(-2)
    const exchange = promptSection('settlement_context', [
      openingSettlementContext(messages, messages.lastIndexOf(latest.at(-1))),
      'Latest exchange:',
      ...latest.flatMap(message => {
        const text = projectAgentMessageText(message, { charName: snapshot.cardName, macroState: snapshot.macroState })
        return text.trim() ? [(message.role === 'assistant' ? 'Story: ' : 'Player: ') + text] : []
      })
    ].filter(Boolean).join('\n'))
    const guides = await pluginApi.guideSections?.(snapshot.sessionId) || []
    const guideText = guides.length ? promptSection('user_guide', [
      'Creative direction for this game. Settle only what actually happened in the story.',
      ...guides.map(guide => guide.text)
    ].join('\n')) : ''
    const run = await backgroundAgentRunner.run({
      ...deps.requestAnchor?.(snapshot, taskRun),
      onPersistentSessionReady: id => taskRun.bindSession(id, { stateOnly: true }),
      task: 'settlement', operationId: taskRun.operationId, turn,
      persistent: true, persistentSessionId: trace.sessionId, rewindTo: taskRun.participantRequest.rewindTo,
      selection,
      messages: [{ id: 'settle-' + Date.now().toString(36), role: 'user', regexPlacement: 2,
        content: [{ type: 'text', text: [exchange, guideText].filter(Boolean).join('\n\n') }], source: producerSource('dsh-tavern') }],
      system: '完成启用的后台任务后简短回复完成。', tools: [], maxToolCalls: 12,
      sessionId: snapshot.sessionId, webSearchEnabled: snapshot.webSearchEnabled === true, signal,
      acceptWithoutText: () => true
    })
    trace.sessionId = str(run.traceSessionId) || trace.sessionId
    trace.boundary = Number.isSafeInteger(run.traceBoundary) ? run.traceBoundary : null
    return str(run.text)
  }

  async function runSettlementCycle(chatId, signal, setOperation, { afterOnly = false } = {}) {
    skippedMinCharsChats.delete(chatId)
    const { backgroundTasks, pluginApi, pluginSettlementProgress, taskStateReader, storyEvents } = deps
    const state = await taskStateReader.read(chatId).catch(() => null)
    const gameId = str(state?.sessionId)
    const activity = state ? backgroundTasks.activity(state) : null
    const turnPending = () => Boolean(gameId) && activity?.role === 'settlement' && ['pending', 'running'].includes(activity.phase)
    afterOnly = afterOnly && !turnPending()
    if (gameId && pluginApi.hostBehavior && !(await pluginApi.hostBehavior.forGame(gameId)).backgroundAgents) {
      deps.backgroundAgentRunner?.cancel(gameId)
      await deps.backgroundAgentRunner?.releaseFor(gameId)
      if (!afterOnly) await runSettlement(chatId, signal, setOperation)
      return
    }
    if (typeof deps.readTavernSettings === 'function') {
      const settings = await deps.readTavernSettings()
      if (settings?.backgroundTaskMinCharsEnabled === true) {
        const latestReply = await readLatestAssistant(chatId)
        if (latestReply && latestReply.greeting !== true && latestReply.mvu?.variableRetry !== true) {
          const gate = checkBackgroundTaskMinChars(settings, latestReply)
          if (!gate.allowed) {
            if (!afterOnly) await runSettlement(chatId, signal, setOperation)
            return
          }
        }
      }
    }
    const onStart = label => pluginSettlementProgress.begin(gameId, label)
    // A new turn may have replaced versions plugins are still working on.
    if (gameId) await pluginApi.checkVersions(gameId).catch(() => {})
    // The turn's pipeline (Wiki「设计：background-task-pipeline」): before-tasks, the main settlement
    // with the parallel tasks running alongside it, after-tasks.
    await runPipelineStages([
      { id: 'before', when: () => !afterOnly && turnPending(),
        run: () => pluginApi.runSettlementTasks({ gameId, phase: 'before', signal, onStart }) },
      { id: 'settle', when: () => !afterOnly || Boolean(gameId), run: async () => {
        // Reply-only tasks have no main tools. Close only the tool window, never the MVU or turn.
        if (afterOnly && deps.settlementParticipants && !signal?.aborted) {
          const reply = await readLatestAssistant(chatId)
          if (reply) deps.settlementParticipants.toolsFinished({ ...state, messages: [reply] }, signal)
        }
        const alongside = gameId && !signal?.aborted
          ? pluginApi.runSettlementTasks({ gameId, phase: 'parallel', replyOnly: !turnPending(), signal, onStart })
            .catch(error => console.warn('dsh-tavern: 插件并行任务失败:', str(error?.message || error))) : null
        try { if (!afterOnly) await runSettlement(chatId, signal, setOperation) } finally { await alongside }
      } },
      // Tavern's settlement is committed by now: a plugin-task operation keeps the game busy (and stoppable).
      { id: 'after', when: () => Boolean(gameId) && !signal?.aborted,
        run: () => pluginApi.runSettlementTasks({ gameId, phase: 'after', signal, onStart,
          event: afterOnly ? 'reply-committed' : 'settlement-committed', around: work => {
            if (!afterOnly) storyEvents?.emit('settlement-committed', { sessionId: gameId })
            return inPluginTaskOperation(chatId, work)
          } }) }
    ])
  }
  async function inPluginTaskOperation(chatId, work) {
    const { backgroundTasks, taskStateReader } = deps
    const taskRun = await backgroundTasks.begin(await taskStateReader.read(chatId), 'plugin-task', { queue: true, reuseSnapshot: true })
    try { await work(taskRun.operationId) }
    finally { await taskRun.commit({ stateChanged: false, headerFields: [] }).catch(error => console.warn('dsh-tavern: 插件任务收尾失败:', str(error?.message || error))) }
  }

  const pluginTaskJobs = new Map()
  // A manual plugin task: an exclusive background task, like the ledger; returns once started.
  async function startPluginTask(sessionId, key, input) {
    const { agentRegistry, backgroundTasks, pluginApi, pluginSettlementProgress, taskStateReader } = deps
    const chat = await taskStateReader.forSession(str(sessionId))
    if (!chat || !['story', 'script'].includes(chat.mode)) throw new Error('当前没有游玩对话')
    if (pluginApi.hostBehavior && !(await pluginApi.hostBehavior.forGame(chat.sessionId)).backgroundAgents) throw new Error('本局插件已关闭后台任务，请使用前台对话')
    if (agentRegistry.get(chat.sessionId)?.phase?.kind === 'running' || chat.regenInProgress) throw new Error('请等待正文生成完成后再运行插件任务')
    if (pluginTaskJobs.has(chat.id)) throw new Error('已有插件任务在运行，请等它完成')
    await pluginApi.manualTaskFor(chat.sessionId, key, input)
    const taskRun = await backgroundTasks.begin(chat, 'plugin-task', { reuseSnapshot: true })
    const job = pluginApi.runManualTask({ gameId: chat.sessionId, key, input, operationId: taskRun.operationId, signal: new AbortController().signal,
      onStart: label => pluginSettlementProgress.begin(chat.sessionId, label) })
      .catch(error => console.warn('dsh-tavern: 插件任务失败:', str(error?.message || error)))
      .finally(async () => {
        pluginTaskJobs.delete(chat.id)
        await taskRun.commit({ stateChanged: false, headerFields: [] }).catch(error => console.warn('dsh-tavern: 插件任务收尾失败:', str(error?.message || error)))
      })
    pluginTaskJobs.set(chat.id, job)
    return { started: true }
  }
  async function onSettlementSettled(chatId, signal) {
    if (skippedMinCharsChats.delete(chatId)) return
    const { chatPersistence, storyEvents } = deps
    let latest, turn
    try {
      const head = await chatPersistence.readSlice(chatId, [], ['id', '_storageRevision', 'sessionId', 'cardName', 'mode', 'backgroundTasks'])
      latest = head?.chat
      // The turn just settled, so what follows 本轮结算完 (needs, outputs) knows which turn it is.
      if (Number.isSafeInteger(head?.messageCount) && head.messageCount > 0) {
        const last = (await chatPersistence.readSlice(chatId, [head.messageCount - 1], []))?.chat?.messages?.at(-1)
        if (last?.role === 'assistant' && Number.isSafeInteger(Number(last.turn)) && Number(last.turn) > 0) turn = Number(last.turn)
      }
    } catch { latest = latest ?? null }
    if (!signal.aborted && latest !== undefined) storyEvents.emit('turn-settled', { chatId, latest, ...(turn ? { turn } : {}) })
  }

  return Object.freeze({ runSettlement, runCycle: runSettlementCycle, onSettled: onSettlementSettled, startPluginTask, pluginTaskJob: chatId => pluginTaskJobs.get(chatId) })
}
