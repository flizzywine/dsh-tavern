import { storyRoundInputIndex } from './player-input-content.js'
import { settlementTurn } from './chat-session-state.js'
import { collectMvuHelperContext } from './mvu-background-settlement.js'
import { applyMvuSettlementEffect } from './mvu-settlement-effect.js'
import { cardMvuLimits } from './mvu-limits.js'
import { resolveMvuClassification } from './mvu-classification.js'
import { mergeDerivedAutoClassification } from './mvu-derived-graph.js'
import { extractCardMvuVisibility } from './mvu-visibility.js'
import { projectAgentMessageText } from './runtime-content-projection.js'
import { pendingMvuTarget } from './settlement-turn.js'
import { settledVariables } from './read-variables.js'
import { normalizeBackgroundTasks } from './tavern-settings.js'
import { settlementBudgetRuleText } from './narrative-damper.js'
import { normalizeDebugDirective, parseDebugPrefix } from './debug-prefix.js'
import { resolveTurnGuides } from './turn-guides.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function canReplayPendingSubmission(snapshot, { delivery, receipt }) {
  if (!delivery) {
    // Before delivery checkpoints existed, a wait receipt stored the original submission.
    return receipt?.status === 'pending' && receipt.summary === '等待本地 MVU 执行器恢复'
  }
  if (delivery.proposalStage === 'raw') return true
  if (delivery.version !== 1 || delivery.proposalStage !== undefined
    || delivery.taskId !== delivery.operationId || receipt?.status !== 'pending') return false
  // A committed first defer replaced the checkpoint with the original submission. Later
  // attempts could have replayed a processed checkpoint or left accepted segments out of the save.
  const operation = snapshot.timeline?.operations?.[delivery.operationId]
  if (operation?.kind !== 'agent' || operation.role !== 'settlement' || operation.status !== 'deferred'
    || operation.committedRevision !== delivery.revision) return false
  return str(receipt.diagnosticId).endsWith(delivery.provider?.owner ? ':resume' : ':attempt-1')
}

// Everything one settlement turn knows about official MVU variables
// (Wiki「设计：background-task-pipeline」, engine 1): which reply waits for
// them, the run with its durable delivery and deferral, what the commit and a
// failure write into that reply, and when a retry may restart them. The main
// settlement only asks these questions; it never reads MVU fields itself.
// `deps` is read on each call, so a test may swap a service after creation.
export function createMvuSettlementEngine(deps) {
  // A variable retry settles the variables alone, whatever the game's switches say.
  function settings(snapshot) {
    const variableRetry = snapshot.messages?.some(message => message.mvu?.pending && message.mvu?.variableRetry === true)
    return normalizeBackgroundTasks(variableRetry ? { variables: true } : { ...snapshot.backgroundTasks, variables: true })
  }

  function target(snapshot) {
    return snapshot.mvu && snapshot.mvu.enabled === true && snapshot.mvu.owner === 'official'
      ? pendingMvuTarget(snapshot)
      : null
  }

  // Returns { deferred: true } when the card runtime must apply the submission first.
  async function run({ snapshot, taskRun, card, signal, trace, backgroundTasksSettings, mvuTarget }) {
    const { mvuSettlement, mvuUpdateRules, backgroundModelSelection, tavernScriptDispatch } = deps
    const { pendingSubmission, delivery } = mvuTarget.message.mvu
    if (delivery && snapshot.timeline?.operations?.[delivery.operationId]?.status === 'interrupted') {
      throw new Error('MVU 任务已中断，请重试本轮变量结算')
    }
    if (delivery && (delivery.branchId !== taskRun.basedOn.branchId || delivery.revision !== taskRun.basedOn.revision
      || delivery.lifecycleRevision !== Number(snapshot.tavernHelperLifecycleRevision || 0) || delivery.swipeId !== mvuTarget.swipeId)) throw new Error('MVU 任务目标已过期，旧任务未执行')
    if (!delivery?.prepared && pendingSubmission && !canReplayPendingSubmission(snapshot, mvuTarget.message.mvu)) {
      const summary = '旧版暂缓记录无法确认变量操作是否已处理。正文和已保存的变量已保留，请重试本轮变量结算。'
      throw Object.assign(new Error(summary), { mvuReceipt: {
        version: 1, status: 'interrupted', summary, changes: [], sideEffects: [], failures: []
      } })
    }
    let providerOwner = delivery?.provider?.owner || null
    if (!mvuTarget.message.mvuBaseline || mvuTarget.message.mvuBaseline.swipeId !== mvuTarget.swipeId) {
      mvuTarget.message.mvuBaseline = { swipeId: mvuTarget.swipeId, variables: structuredClone(mvuTarget.variables) }
      await taskRun.checkpointMessage(mvuTarget.messageId, function (draft, target) {
        if (!target || Number(target.swipeId || 0) !== mvuTarget.swipeId
          || Number(draft.tavernHelperLifecycleRevision || 0) !== Number(snapshot.tavernHelperLifecycleRevision || 0)) throw new Error('MVU 任务目标已过期')
        target.mvuBaseline = structuredClone(mvuTarget.message.mvuBaseline)
      })
    }
    const saveDelivery = async function (submission, prepared) {
      signal?.throwIfAborted()
      await taskRun.checkpointMessage(mvuTarget.messageId, function (draft, target) {
        if (!target || Number(target.swipeId || 0) !== mvuTarget.swipeId
          || Number(draft.tavernHelperLifecycleRevision || 0) !== Number(snapshot.tavernHelperLifecycleRevision || 0)) throw new Error('MVU 任务目标已过期')
        target.mvu.pendingSubmission = structuredClone(submission)
        target.mvu.delivery = {
          version: 1, taskId: target.mvu.delivery?.taskId || taskRun.operationId, operationId: taskRun.operationId,
          branchId: taskRun.basedOn.branchId, revision: taskRun.basedOn.revision,
          lifecycleRevision: Number(snapshot.tavernHelperLifecycleRevision || 0),
          swipeId: mvuTarget.swipeId,
          proposalStage: prepared ? 'prepared' : 'raw',
          ...(providerOwner ? { provider: { owner: providerOwner } } : {}),
          ...(prepared ? { prepared: structuredClone({ submission: prepared.submission, receipt: prepared.receipt, effect: prepared.effect, ...(providerOwner ? { providerOwner } : {}) }) } : {})
        }
      })
    }
    const turnNumber = settlementTurn(snapshot)
    const matchingFrame = Object.values(snapshot.foregroundFrames || {})
      .filter(item => item && item.kind === 'foreground' && Number(item.turn) === Number(turnNumber) && (!taskRun.basedOn.branchId || item.branchId === taskRun.basedOn.branchId))
      .at(-1) || null
    const persistedDamper = matchingFrame?.source?.narrativeDamper || null
    const activeDamper = deps.narrativeDamper?.activeRuling?.(snapshot.id, turnNumber)?.ruling || persistedDamper
    const inputIndex = storyRoundInputIndex(snapshot.messages, mvuTarget.messageId)
    const preceding = snapshot.messages[inputIndex]
    const precedingUser = preceding?.role === 'user' ? preceding
      : snapshot.messages.slice(0, mvuTarget.messageId).findLast(message => message?.role === 'user')
    const roundInputs = preceding?.inputTurn && preceding.inputTurn === mvuTarget.message.turn
      ? snapshot.messages.slice(inputIndex, mvuTarget.messageId)
      : precedingUser ? [precedingUser] : []
    const turnUserMessage = roundInputs[0]
    const playerTexts = roundInputs.map(message => projectAgentMessageText(message, { charName: card?.name, macroState: snapshot.macroState }))
    const parsedDebugUser = parseDebugPrefix(turnUserMessage?.sourceText ?? turnUserMessage?.text)
    const debugDirective = matchingFrame?.source?.debugDirective
      || (parsedDebugUser.active
        ? (parsedDebugUser.forceBypass
          ? { instruction: parsedDebugUser.instruction, mode: 'force', forceBypass: true }
          : { instruction: parsedDebugUser.instruction })
        : null)
    const forceBypass = normalizeDebugDirective(debugDirective)?.forceBypass === true
    const baseUpdateRules = await mvuUpdateRules(snapshot, card, mvuTarget)
    const damperBudgetRule = !forceBypass && activeDamper ? settlementBudgetRuleText(activeDamper) : ''
    const baseline = settledVariables(snapshot, mvuTarget.messageId)
    const toolTurns = { after: baseline.turn, upTo: Number(mvuTarget.message.turn) }
    const mvuControllers = typeof deps.pluginApi?.mvuControllersFor === 'function'
      ? (await deps.pluginApi.mvuControllersFor(snapshot.sessionId) || [])
      : []
    const baseClassification = resolveMvuClassification({
      card,
      pluginClassification: mvuControllers.map(item => item?.classification).filter(Boolean)
    })
    const variableClassification = mvuControllers.length
      ? mergeDerivedAutoClassification(baseClassification, mvuControllers)
      : baseClassification
    const mvuVisibility = (typeof deps.mvuVisibilityFor === 'function' ? await deps.mvuVisibilityFor(snapshot, card).catch(() => null) : null)
      ?? extractCardMvuVisibility(card)
      ?? snapshot.mvuVisibility
      ?? snapshot.mvu?.visibility
      ?? null
    const playerAction = mvuTarget.message.playerAction
    if (playerAction && !mvuControllers.some(c => c.owner === playerAction.owner && c.tick)) throw new Error('行动插件未启用，请恢复插件后重新结算')
    const settlementInput = {
      ...(playerAction ? { playerAction } : {}),
      toolSettlementResults: mvuTarget.message.toolSettlementResults,
      onSubmission: submission => saveDelivery(submission),
      onPrepared: prepared => saveDelivery(prepared.submission, prepared),
      guidance: mvuTarget.message.mvu.guidance || '',
      ...(debugDirective ? { debugDirective } : {}),
      ...(forceBypass ? { forceBypass: true } : {}),
      onPersistentSessionReady: id => taskRun.bindSession(id, { stateOnly: true }),
      backgroundTasks: backgroundTasksSettings,
      operationId: taskRun.operationId,
      chatId: snapshot.id,
      branchId: taskRun.basedOn.branchId,
      basedOnRevision: taskRun.basedOn.revision,
      sessionId: snapshot.sessionId,
      turn: turnNumber,
      messageId: mvuTarget.messageId,
      swipeId: mvuTarget.swipeId,
      expectedLifecycleRevision: Math.max(0, Number(snapshot.tavernHelperLifecycleRevision) || 0),
      storyText: projectAgentMessageText(mvuTarget.message, { charName: card && card.name, macroState: snapshot.macroState }),
      currentVariables: mvuTarget.variables,
      helperContext: collectMvuHelperContext(snapshot.messages, mvuTarget.messageId),
      ...(roundInputs.length > 1 ? { playerInputs: playerTexts } : {}),
      // The reply's baseline holds the variables of the last settled reply: tool results of the turns after it are written
      // now, so a reply whose settlement never saved has its values written with the next one.
      toolResults: await deps.turnToolResults?.(snapshot, toolTurns) || [],
      // The tools the background may use to record what the story shows but the reply did not submit (lib/mod-tools.js).
      backfillTools: await deps.turnBackfillTools?.(snapshot, { ...toolTurns, variables: baseline }) || [],
      guides: (await resolveTurnGuides({
        stage: 'settlement', chat: snapshot, turn: turnNumber, guideSections: deps.pluginApi?.guideSections
      })).items,
      variableSchema: mvuTarget.variables.schema,
      variableLimits: [
        ...(cardMvuLimits(card) || []),
        ...(typeof deps.extraVariableLimits === 'function' ? (await deps.extraVariableLimits(card, snapshot) || []) : [])
      ],
      variableConstraints: deps.variableConstraints?.(card, snapshot) || null,
      ...(variableClassification ? { variableClassification } : {}),
      ...(mvuVisibility ? { mvuVisibility } : {}),
      ...(mvuControllers.length ? { mvuControllers } : {}),
      charName: card && card.name,
      macroState: snapshot.macroState,
      updateRules: damperBudgetRule ? [...(Array.isArray(baseUpdateRules) ? baseUpdateRules : []), damperBudgetRule] : baseUpdateRules,
      narrativeDamperRuling: activeDamper,
      previousDamperReport: mvuTarget.message.mvu?.receipt?.damper || null,
      webSearchEnabled: snapshot.webSearchEnabled === true
    }
    async function assertProviderActive(owner, stage) {
      if (!owner) return
      const active = await deps.pluginApi?.mvuProviderActive?.({ gameId: snapshot.sessionId, owner })
      if (active !== true) throw new Error('MVU provider 已卸载、停用或不再绑定当前卡，' + stage + '已取消')
    }
    async function finishProvider(result) {
      if (['pending', 'stale', 'error', 'partial'].includes(result.receipt?.status)) return result
      await assertProviderActive(providerOwner, '结算提交')
      if (providerOwner) result.providerOwner = providerOwner
      await settlementInput.onPrepared(result)
      return result
    }
    let mvuResult
    if (delivery?.prepared) {
      if (delivery.provider) await assertProviderActive(delivery.provider.owner, '已准备的操作提交')
      mvuResult = structuredClone(delivery.prepared)
      if (!mvuResult.providerOwner && delivery.provider?.owner) mvuResult.providerOwner = delivery.provider.owner
    } else if (pendingSubmission && typeof pendingSubmission === 'object') {
      if (delivery?.provider) await assertProviderActive(delivery.provider.owner, '已保存的操作投递')
      mvuResult = await mvuSettlement.resumeVariables({
        ...settlementInput,
        ...(delivery?.provider ? { onPrepared: undefined } : {}),
        submission: pendingSubmission
      })
      if (delivery?.provider) mvuResult = await finishProvider(mvuResult)
    } else {
      const provider = deps.pluginApi?.mvuProvider
      let provided = null
      if (typeof provider === 'function') {
        const playerInput = playerTexts.filter(Boolean).join('\n')
        provided = await provider({
          gameId: snapshot.sessionId, turn: settlementInput.turn,
          input: playerInput, storyText: settlementInput.storyText,
          currentVariables: settlementInput.currentVariables, variableSchema: settlementInput.variableSchema,
          swipe: mvuTarget.swipeId, branch: taskRun.basedOn.branchId,
          lifecycleRevision: settlementInput.expectedLifecycleRevision,
          storageRevision: taskRun.basedOn.revision, signal
        })
      }
      if (provided !== null && provided !== false) {
        if (!provided || !Array.isArray(provided.operations)) throw new Error('MVU provider 返回值无效')
        if (typeof mvuSettlement.resumeProviderVariables !== 'function') throw new Error('MVU provider 缺少官方事务恢复入口')
        providerOwner = provided.owner
        await assertProviderActive(providerOwner, '官方事务派发')
        // onSubmission saves before dispatch. Check provider ownership again before preparing the result.
        mvuResult = await mvuSettlement.resumeProviderVariables({
          ...settlementInput,
          onPrepared: undefined,
          submission: { operations: provided.operations }
        })
        mvuResult = await finishProvider(mvuResult)
      } else {
        const selection = backgroundModelSelection(snapshot)
        if (selection === null) throw new Error('没有可用的模型配置，请先在当前会话的模型选择器中选择模型')
        let failure = null
        try {
          mvuResult = await mvuSettlement.settleVariables({
            ...settlementInput,
            selection,
            persistentSessionId: trace.sessionId,
            signal
          })
          if (['error', 'partial'].includes(mvuResult.receipt?.status)) failure = mvuResult.receipt.summary || mvuResult.receipt.failures?.[0]?.message || ''
        } catch (error) {
          if (signal?.aborted || !settlementInput.toolResults.length) throw error
          failure = str(error?.message || error)
        }
        // The background failed: what the tools settled is written alone; the story's own variables wait for a retry.
        if (failure !== null && settlementInput.toolResults.length) {
          mvuResult = await mvuSettlement.resumeVariables({ ...settlementInput, submission: { operations: [] } })
          if (['updated', 'unchanged'].includes(mvuResult.receipt?.status)) {
            mvuResult.receipt.summary = '后台结算没有完成（' + failure + '）：只写入了工具算定的值，其余变量可以重试结算。'
            mvuResult.receipt.toolOnly = true
          }
        }
      }
    }
    const text = str(mvuResult.text)
    trace.sessionId = str(mvuResult.traceSessionId) || trace.sessionId
    trace.boundary = Number.isSafeInteger(mvuResult.traceBoundary) ? mvuResult.traceBoundary : null
    if (mvuResult.receipt?.status === 'pending') {
      const runtimeState = tavernScriptDispatch.status(snapshot.sessionId, Number(snapshot.tavernHelperLifecycleRevision) || 0)
      if (runtimeState.initializationError) throw new Error(runtimeState.initializationError)
      const saved = await taskRun.defer({
        participant: taskRun.participant({ sessionId: trace.sessionId, boundary: trace.boundary }),
        apply(draft) {
          const target = draft.messages[mvuTarget.messageId]
          target.mvu.pendingSubmission = structuredClone(mvuResult.submission || pendingSubmission)
          target.mvu.receipt = structuredClone(mvuResult.receipt)
          draft.settleStatus = 'pending'
          draft.settleError = null
        }
      })
      // The model has finished its tools; only variable delivery is deferred.
      if (saved?.status === 'deferred') deps.settlementParticipants?.toolsFinished(snapshot, signal)
      return { deferred: true }
    }
    if (['error', 'partial'].includes(mvuResult.receipt?.status)) {
      const error = new Error(mvuResult.receipt.summary || mvuResult.receipt.failures?.[0]?.message || '变量结算失败，请重试结算')
      error.mvuReceipt = mvuResult.receipt
      throw error
    }
    return { text, mvuResult }
  }

  // The commit's MVU share: which messages it touches, whether the game state moved, and
  // what it writes into the reply.
  function completion({ mvuTarget, mvuResult }) {
    const changes = mvuResult?.effect?.changes || []
    return {
      messageIndices: mvuTarget && changes.every(c => c.path[0] !== 'messages' || Number.isInteger(c.path[1]))
        ? [mvuTarget.messageId, ...changes.filter(c => c.path[0] === 'messages').map(c => c.path[1])] : null,
      stateChanged: Boolean(changes.length) || Boolean(mvuResult && mvuResult.receipt && mvuResult.receipt.status === 'updated'),
      apply(draft, scope) {
        if (mvuResult?.providerOwner && deps.pluginApi?.mvuProviderRegistered?.(mvuResult.providerOwner) !== true) {
          throw new Error('MVU provider 已卸载，拒绝提交其变量效果')
        }
        if (mvuResult && mvuResult.effect) applyMvuSettlementEffect(draft, mvuResult.effect, scope)
        if (mvuResult !== null) {
          const target = draft.messages[mvuTarget.messageId]
          if (target && target.role === 'assistant' && Math.max(0, Number(target.swipeId) || 0) === mvuTarget.swipeId) {
            const receipt = structuredClone(mvuResult.receipt)
            target.mvu = {
              pending: false,
              modified: receipt.status === 'updated',
              diagnostics: [...(receipt.status === 'stale' || receipt.toolOnly ? [{ message: receipt.summary }] : []),
                ...(receipt.backfillRefused || []).map(message => ({ message: '正文与规则不一致：' + message })),
                ...(receipt.missingRequiredTools || []).map(name => ({ message: '必交插件结算工具未提交：' + name }))],
              events: receipt.status === 'stale' ? [] : ['MESSAGE_RECEIVED'],
              receipt
            }
          }
        }
      }
    }
  }

  // A failed settlement closes the waiting reply's variables with an error receipt.
  // Returns whether the save had such a reply.
  function recordFailure(latest, error, message) {
    const mvuTarget = pendingMvuTarget(latest)
    if (mvuTarget === null) return false
    mvuTarget.message.mvu = {
      pending: false,
      modified: false,
      diagnostics: [{ message }],
      events: [],
      receipt: error?.mvuReceipt ? structuredClone(error.mvuReceipt) : { version: 1, status: 'error', summary: '', changes: [], failures: [{ command: '', message }] }
    }
    deps.settlementParticipants?.closed(latest, mvuTarget.messageId)
    return true
  }

  // The player retries the latest reply's settlement. Not an official MVU game: 'none'.
  // A waiting delivery is sent again as it was ('redeliver'); otherwise the reply's
  // variables restart from their baseline ('reset', written into target.message.mvu).
  function prepareRetry({ chat, target, guidance, activity }) {
    if (!(chat.mvu && chat.mvu.enabled === true && chat.mvu.owner === 'official')) return 'none'
    if (!target.message.mvu) throw new Error('当前最新正文没有可重试的变量结算')
    // A stopped delivery can still have a persisted wait receipt. The timeline
    // is terminal, so an explicit retry plans again from the current baseline.
    const interrupted = activity.phase === 'failed' && activity.role === 'settlement' && activity.reason === 'interrupted'
    if (target.message.mvu.receipt?.status === 'pending' && !interrupted) {
      if (str(guidance).trim()) throw new Error('等待中的任务只能重新投递，不能追加指导意见重新生成变量计划')
      if (!target.message.mvu.pendingSubmission && !target.message.mvu.delivery?.prepared) throw new Error('当前任务尚未保存可重新投递的变量操作，请等待或停止后台任务')
      if (activity.phase !== 'pending') throw new Error('等待中的结算状态已经变化，请刷新后重试')
      // Reuse the durable submission/effect and the existing per-chat job.
      // Never reset MVU state or request another model plan on redelivery.
      return 'redeliver'
    }
    const swipeId = Math.max(0, Number(target.message.swipeId) || 0)
    if (!target.message.mvuBaseline || target.message.mvuBaseline.swipeId !== swipeId) {
      if (['updated', 'unchanged', 'partial'].includes(target.message.mvu.receipt?.status)) {
        throw new Error('这轮旧记录没有结算前快照，无法安全重新结算变量')
      }
    }
    deps.settlementParticipants?.retrying(target.message)
    target.message.mvu = { pending: true, variableRetry: true, guidance: guidance === undefined ? str(target.message.mvu?.guidance).trim() : str(guidance).trim(), modified: false, diagnostics: [], events: [] }
    return 'reset'
  }

  return Object.freeze({ settings, target, run, completion, recordFailure, prepareRetry })
}
