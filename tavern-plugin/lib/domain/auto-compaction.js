import { compactionFailureMessage } from './compaction-failure.js'
import { RETAINED_STORY_ROUNDS } from './story-compaction.js'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { TIMELINE_MEMBERS, memberName } from './background-members.js'

const CAPACITY_WARNING = '无法取得当前模型上下文容量，自动压缩暂停；请配置模型窗口或改用轮数模式。'
const SETTLEMENT_DEFERRED = '状态结算尚未完成，请在结算后重试压缩。'
const HIGH_CONTEXT_WARNING = '压缩后上下文仍较高，请检查固定背景长度或选择更大窗口的模型。'
const MEASUREMENT_FAILED_WARNING = '压缩后上下文占用测量失败，压缩结果已保存。'

export function compactionPolicy(value = {}) {
  const mode = value.mode ?? 'manual'
  const rounds = value.rounds ?? 20, percent = value.percent ?? 80
  // Story rounds kept verbatim after the summary (no settings UI; 0 restores DSH's behavior).
  const retainRounds = value.retainRounds ?? RETAINED_STORY_ROUNDS
  if (!['manual', 'rounds', 'percent', 'off'].includes(mode)) throw new Error('请选择有效的上下文压缩模式')
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 1000) throw new Error('自动压缩轮数须为 1–1000 的整数')
  if (!Number.isInteger(percent) || percent < 10 || percent > 95) throw new Error('自动压缩比例须为 10–95 的整数')
  if (!Number.isInteger(retainRounds) || retainRounds < 0 || retainRounds > 100) throw new Error('压缩保留轮数须为 0–100 的整数')
  return { mode, rounds, percent, retainRounds, revision: value.revision || 0 }
}
export function contextCompactionPolicy(value = {}) {
  const source = value && typeof value === 'object' ? value : {}
  if (!Object.hasOwn(source, 'foreground') && !Object.hasOwn(source, 'background')) {
    const legacy = compactionPolicy(source)
    return {
      foreground: legacy,
      background: { mode: legacy.mode, rounds: legacy.rounds, percent: legacy.percent, revision: legacy.revision },
    }
  }
  const foreground = compactionPolicy(source.foreground ?? {})
  const rawBackground = source.background ?? {}
  const background = compactionPolicy({ ...rawBackground, retainRounds: RETAINED_STORY_ROUNDS })
  return {
    foreground,
    background: { mode: background.mode, rounds: background.rounds, percent: background.percent, revision: background.revision },
  }
}
export function storyRoundKeys(chat) {
  return [...new Set((chat.messages || []).filter(m => m.role === 'assistant' && !m.greeting && Number.isSafeInteger(m.turn)).map(m => String(m.turn)))]
}

/** Server-owned operation; persisted side receipts prevent repeating a successful side. */
export function createAutoCompaction(deps) {
  const jobs = new Map(), reserved = new Set()
  const blocked = chat => reserved.has(chat.id) || chat.contextCompaction?.operation?.status === 'running'
  // Compaction progress reaches the page through session reads; announce each
  // write so an open panel refreshes from the signal instead of polling.
  async function save(id, mutate) {
    const result = await deps.updateChat(id, chat => {
      const previous = chat.contextCompaction || {}
      const next = mutate(previous)
      if (next === previous) return undefined
      chat.contextCompaction = next
      return chat
    }, { source: 'compaction.server' })
    try { deps.onState?.(id, result) } catch { /* A missed announcement only costs one fallback poll. */ }
    return result
  }
  async function discardForeignOperation(chat) {
    const operation = chat.contextCompaction?.operation
    if (operation?.status !== 'running' || !operation.foregroundSessionId || operation.foregroundSessionId === chat.sessionId) return chat
    // Older forks copied the source's active compaction receipt. Its targets
    // belong to that source and must never be dispatched or recovered here.
    return save(chat.id, old => old.operation?.id === operation.id ? { ...old, operation: null, warning: '' } : old)
  }
  async function run(sessionId, options = {}) {
    // Idle manual-policy checks do not need round history. Active operations
    // and enabled policies retain the complete eligibility/recovery path below.
    if (deps.readMetadata && !options.manual) {
      const metadata = await deps.readMetadata(sessionId)
      if (!metadata || !['story', 'script'].includes(metadata.mode)) return null
      if (!jobs.has(metadata.id) && metadata.contextCompaction?.operation?.status !== 'running') {
        let policy
        try { policy = contextCompactionPolicy(await deps.policy()) }
        catch { /* The normal job path persists policy/configuration errors. */ }
        if (policy && !['rounds', 'percent'].includes(policy.foreground.mode) && policy.background.mode !== 'rounds') return null
      }
    }
    // Eligibility uses only rounds, timeline and compaction metadata. Load full
    // history only after deciding to perform compression under the exclusive lock.
    const chat = await (deps.readState || deps.readChat)(sessionId)
    if (!chat || !['story', 'script'].includes(chat.mode)) return null
    if (jobs.has(chat.id)) {
      const active = jobs.get(chat.id)
      let result
      try { result = await active.promise } catch (error) {
        if (!options.manual || active.manual || active.performed) throw error
      }
      let needsManual = options.manual && !active.manual && !active.performed
      if (options.manual && !active.manual && active.performed) {
        const current = await (deps.readState || deps.readChat)(sessionId)
        if (current && current.id === chat.id) {
          const policy = contextCompactionPolicy(await deps.policy())
          const foregroundNeeded = policy.foreground.mode !== 'off' && Boolean(current.sessionId)
          const backgroundNeeded = policy.background.mode !== 'off'
            && Boolean(current.timeline?.participants?.background?.sessionId)
          needsManual = (foregroundNeeded && result?.foreground?.status !== 'succeeded')
            || (backgroundNeeded && result?.background?.status !== 'succeeded')
        }
      }
      const retryDeferred = result?.status === 'deferred' && result.reason !== 'settlement' && (options.openTurnCompact || options.manual)
      if (result?.reason === 'settlement' || (!needsManual && !retryDeferred)) return result
      if (jobs.get(chat.id) === active) jobs.delete(chat.id)
      options.signal?.throwIfAborted()
      const reuseOperationId = needsManual && result?.status === 'completed' ? result.id || '' : ''
      return run(sessionId, reuseOperationId ? { ...options, reuseOperationId } : options)
    }
    const job = { manual: Boolean(options.manual), performed: false }
    job.promise = execute(chat, options, job)
    jobs.set(chat.id, job)
    try { return await job.promise } catch (error) {
      try {
        const message = compactionFailureMessage(error)
        const current = job.operation
        const operation = current && await interruptedOperation(current, message)
        await save(chat.id, old => {
          if (operation) {
            if (old.operation?.id !== operation.id || old.operation.status !== 'running') return old
            return { ...old, operation, warning: message,
              ...(operation.foreground?.status === 'succeeded' && operation.rounds ? { baseline: operation.rounds } : {}),
              ...(operation.background?.status === 'succeeded' && operation.rounds ? { backgroundBaseline: operation.rounds } : {}) }
          }
          return old.operation?.status === 'running' ? old : { ...old, warning: message }
        })
      } catch (recoveryError) {
        // A removed save or unavailable store must not hide the original error.
        console.warn('dsh-tavern: 保存压缩故障状态失败', chat.id, recoveryError?.message || recoveryError)
      }
      throw error
    } finally {
      if (jobs.get(chat.id) === job) { jobs.delete(chat.id); reserved.delete(chat.id) }
    }
  }
  async function execute(initial, options, job) {
    const signal = options.signal || new AbortController().signal
    let chat = await discardForeignOperation(initial)
    if (!chat) return null
    let state = chat.contextCompaction || {}
    const policy = contextCompactionPolicy(await deps.policy())
    const foregroundPolicy = policy.foreground, backgroundPolicy = policy.background
    const automaticForeground = ['rounds', 'percent'].includes(foregroundPolicy.mode)
    const automaticBackground = backgroundPolicy.mode === 'rounds'
    // Idle policies with no automatic side and no running recovery need no read or write.
    if (!options.manual && state.operation?.status !== 'running' && !automaticForeground && !automaticBackground) return null
    if (options.manual && state.operation?.status !== 'running' && foregroundPolicy.mode === 'off' && backgroundPolicy.mode === 'off') return null
    let rounds = storyRoundKeys(chat)
    const branch = chat.timeline?.branchId || ''
    const policyKey = JSON.stringify(foregroundPolicy)
    const backgroundPolicyKey = JSON.stringify(backgroundPolicy)
    if (state.operation?.status !== 'running') {
      const sessionChanged = state.sessionId !== chat.sessionId || state.branch !== branch
      const foregroundChanged = sessionChanged || state.policyKey !== policyKey
      const backgroundChanged = sessionChanged || state.backgroundPolicyKey !== backgroundPolicyKey
      if (foregroundChanged || backgroundChanged) {
        chat = await save(chat.id, old => {
          const previous = old.operation
          let operation = previous
          let warning = old.warning || ''
          const hadWarning = Boolean(old.warning)
          const failureWarning = side => `上下文压缩未全部完成。${side}：${previous[side === '前台' ? 'foreground' : 'background'].message || '压缩失败'} 请根据具体原因处理。`
          const foregroundWarning = op => [
            Number.isFinite(op.afterPercent) && op.afterPercent >= foregroundPolicy.percent ? HIGH_CONTEXT_WARNING : '',
            op.measurementFailed === true || String(old.warning || '').includes(MEASUREMENT_FAILED_WARNING) ? MEASUREMENT_FAILED_WARNING : '',
          ].filter(Boolean).join(' ')
          if (foregroundChanged && backgroundChanged) {
            operation = null
            warning = ''
          } else if (foregroundChanged) {
            // Only invalidate foreground's receipt/suppression; keep a
            // background receipt so manual joins can reuse it and failures stay
            // suppressed until fresh rounds arrive.
            if (previous && (previous.background?.status === 'succeeded'
              ? ['completed', 'partial', 'failed', 'deferred'].includes(previous.status)
              : previous.background?.status === 'failed' && ['partial', 'failed', 'deferred'].includes(previous.status))) {
              const rest = { ...previous }
              delete rest.afterPercent
              delete rest.measurementFailed
              operation = {
                ...rest,
                status: previous.background.status === 'succeeded' ? 'completed' : 'failed',
                foreground: { status: 'skipped' },
                receiptReuse: true,
              }
              warning = hadWarning && previous.background.status === 'failed' ? failureWarning('后台') : ''
            } else {
              operation = null
              warning = ''
            }
          } else {
            // Only invalidate background's receipt/suppression; keep foreground's
            // successful no-progress bound or failed-side suppression.
            const foregroundStatus = previous?.foreground?.status
            const keep = foregroundStatus === 'succeeded'
              ? ['completed', 'partial', 'failed'].includes(previous.status)
              : foregroundStatus === 'failed' && ['partial', 'failed'].includes(previous.status)
            operation = keep
              ? { ...previous, status: foregroundStatus === 'failed' ? 'failed' : 'completed', background: { status: 'skipped' }, receiptReuse: true }
              : null
            if (!keep || !hadWarning) warning = ''
            else if (foregroundStatus === 'failed') warning = failureWarning('前台')
            else warning = foregroundWarning(operation)
          }
          return {
            ...old,
            sessionId: chat.sessionId,
            branch,
            policyKey,
            backgroundPolicyKey,
            baseline: foregroundChanged ? rounds : (old.baseline || rounds),
            backgroundBaseline: backgroundChanged ? rounds : (old.backgroundBaseline || rounds),
            operation,
            warning,
          }
        })
        state = chat.contextCompaction || {}
      }
    }
    let operation = state.operation
    const recover = operation?.status === 'running'
    if (recover) job.operation = operation
    let runForeground = false, runBackground = false
    if (!options.manual && !recover) {
      const foregroundBaseline = state.baseline || []
      const backgroundBaseline = state.backgroundBaseline || []
      const foregroundFresh = rounds.filter(key => !foregroundBaseline.includes(key))
      const backgroundFresh = rounds.filter(key => !backgroundBaseline.includes(key))
      const failedBefore = side => ['partial', 'failed'].includes(operation?.status) && operation?.[side]?.status === 'failed'
      const suppressed = (side, fresh, sidePolicy) => {
        if (!failedBefore(side)) return false
        const added = fresh.filter(key => !(operation.rounds || []).includes(key)).length
        return added < (sidePolicy.mode === 'rounds' ? sidePolicy.rounds : 1)
      }
      if (foregroundPolicy.mode === 'rounds') {
        runForeground = foregroundFresh.length >= foregroundPolicy.rounds
      } else if (foregroundPolicy.mode === 'percent') {
        const pressure = await deps.pressure(options.agent, signal, options.pendingMessages, initial.sessionId)
        if (!pressure || !Number.isFinite(pressure.percent)) {
          if (state.warning !== CAPACITY_WARNING) await save(chat.id, old => ({ ...old, warning: CAPACITY_WARNING }))
        } else {
          // A valid measurement restores automatic checks even below the threshold.
          // Do not erase unrelated operation failures or rewrite healthy state each tick.
          if (state.warning === CAPACITY_WARNING) {
            chat = await save(chat.id, old => ({ ...old, warning: old.warning === CAPACITY_WARNING ? '' : old.warning }))
            state = chat.contextCompaction || {}
          }
          runForeground = pressure.percent >= foregroundPolicy.percent
          // No useful progress since the last successful foreground compression: do not
          // compress in a loop. Missing afterPercent keeps the upstream conservative self-bound.
          if (runForeground && !foregroundFresh.length && operation?.foreground?.status === 'succeeded'
            && (['partial', 'failed'].includes(operation.status)
              || (operation.status === 'completed' && pressure.percent <= (operation.afterPercent ?? pressure.percent)))) {
            runForeground = false
          }
        }
      }
      if (runForeground && suppressed('foreground', foregroundFresh, foregroundPolicy)) runForeground = false
      if (backgroundPolicy.mode === 'rounds' && chat.timeline?.participants?.background?.sessionId) {
        runBackground = backgroundFresh.length >= backgroundPolicy.rounds
        if (runBackground && suppressed('background', backgroundFresh, backgroundPolicy)) runBackground = false
      }
      if (!runForeground && !runBackground) return failedBefore('foreground') || failedBefore('background') ? operation : null
    } else if (options.manual && !recover) {
      runForeground = foregroundPolicy.mode !== 'off' && Boolean(chat.sessionId)
      runBackground = backgroundPolicy.mode !== 'off' && Boolean(chat.timeline?.participants?.background?.sessionId)
      if (!runForeground && !runBackground) return null
    }
    if (!recover) {
      // Wait for preceding settlement. No reservation yet: it must be allowed to finish.
      const deadline = performance.now() + 5000
      let settlementRequested = false
      let interval = 50
      const deferred = () => ({ status: 'deferred', reason: 'settlement', message: SETTLEMENT_DEFERRED })
      while (true) {
        signal.throwIfAborted()
        chat = await (deps.readState || deps.readChat)(initial.sessionId)
        if (chat?.id !== initial.id || chat.sessionId !== initial.sessionId) return null
        const activity = deps.activity(chat)
        if (chat.settleStatus === 'waiting-runtime') return deferred()
        if (activity.role === 'settlement' && activity.phase === 'pending' && deps.settle) {
          const waiting = Object.values(chat.timeline?.operations || {}).some(op => op.role === 'settlement'
            && op.status === 'deferred' && op.roundOperationId === activity.operationId
            && op.basedOn?.branchId === chat.timeline.branchId && op.basedOn?.revision === chat.timeline.revision)
          if (settlementRequested || waiting) return deferred()
          settlementRequested = true
          const timer = new AbortController()
          try {
            const result = await Promise.race([
              deps.settle(chat.id),
              delay(Math.max(0, deadline - performance.now()), deferred(), { signal: AbortSignal.any([signal, timer.signal]) })
            ])
            if (result?.status === 'deferred') return deferred()
          } finally { timer.abort() }
          continue
        }
        if (!activity.busy && !['pending', 'running'].includes(activity.phase)) break
        if (performance.now() >= deadline) return deferred()
        await delay(interval, undefined, { signal })
        interval = Math.min(interval * 2, 500)
      }
    }
    await deps.exclusive(initial.id, async () => {
      chat = await deps.readChat(initial.sessionId)
      if (chat?.id !== initial.id || chat.sessionId !== initial.sessionId) return
      const activity = deps.activity(chat)
      if (activity.busy || (!recover && activity.phase === 'pending')) throw new Error('后台任务刚开始，请稍后重试压缩')
      reserved.add(chat.id)
      job.performed = true
      if (!recover) {
        state = chat.contextCompaction || {}
        rounds = storyRoundKeys(chat)
        const reuseCompleted = options.manual && options.reuseOperationId
          && state.operation?.status === 'completed' && state.operation.id === options.reuseOperationId
        const reuseRetained = options.manual && state.operation?.receiptReuse === true
          && ['completed', 'partial', 'failed'].includes(state.operation.status)
        const previous = ((options.manual && ['partial', 'failed'].includes(state.operation?.status))
            || state.operation?.status === 'deferred' || reuseCompleted || reuseRetained)
          && state.operation.branch === (chat.timeline?.branchId || '')
          && state.operation.revision === chat.timeline?.revision
          && JSON.stringify(state.operation.rounds) === JSON.stringify(rounds) ? state.operation : null
        async function receipt(side, target, active) {
          if (!active || !target) return { status: 'skipped' }
          const old = previous?.[side]
          if (old?.status === 'succeeded' && previous[side + 'SessionId'] === target
            && old.after !== undefined) {
            // An unavailable side must not prevent the other side from running.
            try { if (old.after === await deps.checkpoint(target)) return old } catch {}
          }
          return { status: 'pending' }
        }
        let beforePressure = null
        // Only a run that includes the foreground can save foreground pressure.
        if (runForeground && typeof deps.pressure === 'function') {
          try { beforePressure = await deps.pressure(options.agent, signal, options.pendingMessages, initial.sessionId) } catch {}
        }
        operation = { id: randomUUID(), status: 'running', reason: options.manual ? 'manual' : (runForeground ? foregroundPolicy.mode : backgroundPolicy.mode), startedAt: Date.now(),
          foregroundSessionId: runForeground ? chat.sessionId : '', rounds, branch: chat.timeline?.branchId || '', revision: chat.timeline?.revision,
          ...(Number.isFinite(beforePressure?.totalTokens) ? { beforeTokens: beforePressure.totalTokens } : {}),
          ...(Number.isFinite(beforePressure?.percent) ? { beforePercent: beforePressure.percent } : {}),
          foreground: await receipt('foreground', chat.sessionId, runForeground) }
        // Every member whose Session the save binds is compacted beside the foreground.
        for (const member of TIMELINE_MEMBERS) {
          const target = chat.timeline?.participants?.[member]?.sessionId || ''
          const active = member === 'background' ? runBackground : false
          operation[member + 'SessionId'] = active ? target : ''
          operation[member] = await receipt(member, target, active)
        }
        job.operation = operation
        await save(chat.id, old => ({ ...old, operation, warning: '' }))
      }
    })
    if (!job.performed) return null
    try {
      let deferred = false
      async function saveOperation(mutate) {
        // A skipped journal update returns the current chat, not a write receipt.
        let applied = false
        const saved = await save(initial.id, old => {
          // A store that runs the mutation again on a write conflict reports only the last run.
          applied = false
          if (old.operation?.id !== operation.id || old.operation.status !== 'running') return old
          applied = true
          return mutate(old)
        })
        return applied ? saved : null
      }
      const saveSide = async side => {
        const receipt = structuredClone(operation[side])
        const saved = await saveOperation(old => ({ ...old, operation: { ...old.operation, [side]: receipt } }))
        if (!saved) throw new Error('上下文压缩所属的对话或操作已变化')
      }
      // An operation saved before a member existed has no side for it.
      const sides = ['foreground', ...TIMELINE_MEMBERS].filter(side => operation[side])
      // independent Sessions compact in parallel; merge receipts and drain all before releasing the reservation.
      const settled = await Promise.allSettled(sides.map(async side => {
        const target = operation[side + 'SessionId']
        if (!target || ['succeeded', 'skipped'].includes(operation[side].status)) return
        try {
          signal.throwIfAborted()
          if (operation[side].status === 'dispatching') {
            const evidence = await deps.recover(target, operation[side].before)
            if (evidence === 'succeeded') operation[side] = { status: 'succeeded', after: await deps.checkpoint(target), message: '已从原生压缩记录恢复' }
            else throw new Error('上次压缩结果未确认，请检查会话后手动重试')
          } else {
            const before = await deps.checkpoint(target)
            operation[side] = { status: 'dispatching', before }
            await saveSide(side)
            if (side !== 'foreground') await deps.markBackground(chat.id, target, side)
            const result = await deps.compact(target, side, options, signal, initial.sessionId)
            operation[side] = { status: 'succeeded', after: await deps.checkpoint(target), message: result?.message || (result ? '压缩完成' : '没有可压缩的历史') }
          }
        } catch (error) {
          // A queued player message can win the idle-maintenance race. Retry at its pre-step.
          if (side === 'foreground' && !options.manual && !options.openTurnCompact && error.code === 'busy') {
            operation.foreground = { status: 'pending' }
            deferred = true
          } else {
            operation[side] = { status: 'failed', message: compactionFailureMessage(error) }
          }
        }
        await saveSide(side)
      }))
      const rejected = settled.find(result => result.status === 'rejected')
      if (rejected) throw rejected.reason
      if (deferred) {
        operation.status = 'deferred'
        const saved = await saveOperation(old => ({
          ...old,
          operation: { ...old.operation, status: 'deferred' },
          ...(old.operation?.foreground?.status === 'succeeded' && old.operation.rounds ? { baseline: old.operation.rounds } : {}),
          ...(old.operation?.background?.status === 'succeeded' && old.operation.rounds ? { backgroundBaseline: old.operation.rounds } : {}),
          warning: '',
        }))
        return saved ? operation : null
      }
      const success = side => ['succeeded', 'skipped'].includes(operation[side].status)
      operation.status = sides.every(success) ? 'completed' : sides.some(side => operation[side].status === 'succeeded') ? 'partial' : 'failed'
      operation.completedAt = Date.now()
      let measurementWarning = ''
      const measureAfter = typeof deps.pressure === 'function' && operation.foreground?.status === 'succeeded'
        && (foregroundPolicy.mode === 'percent' || operation.status === 'completed')
      if (measureAfter) {
        try {
          const after = await deps.pressure(options.agent, signal, options.pendingMessages, initial.sessionId)
          if (Number.isFinite(after?.percent)) operation.afterPercent = after.percent
          if (Number.isFinite(after?.totalTokens)) operation.afterTokens = after.totalTokens
          if (Number.isFinite(after?.modelWindow)) operation.afterContextWindow = after.modelWindow
          if (Number.isFinite(operation.beforeTokens) && Number.isFinite(after?.totalTokens)) {
            operation.savedTokens = Math.max(0, Math.round(operation.beforeTokens - after.totalTokens))
          }
        } catch {
          // Measurement is advisory; even cancellation here cannot undo the
          // already committed per-side receipts or leave maintenance running.
          if (foregroundPolicy.mode === 'percent') {
            measurementWarning = MEASUREMENT_FAILED_WARNING
            operation.measurementFailed = true
          }
        }
      }
      const failures = sides.filter(side => operation[side].status === 'failed')
        .map(side => `${side === 'foreground' ? '前台' : side === 'background' ? '后台' : '后台' + memberName(side)}：${operation[side].message}`).join('；')
      const resultWarning = operation.status === 'completed'
        ? (operation.afterPercent >= foregroundPolicy.percent ? HIGH_CONTEXT_WARNING : '')
        : `上下文压缩未全部完成。${failures} 请根据具体原因处理。`
      const saved = await saveOperation(old => ({ ...old, operation: structuredClone(operation),
        ...(operation.foreground.status === 'succeeded' && operation.rounds ? { baseline: operation.rounds } : {}),
        ...(operation.background?.status === 'succeeded' && operation.rounds ? { backgroundBaseline: operation.rounds } : {}),
        warning: [resultWarning, measurementWarning].filter(Boolean).join(' ') }))
      if (!saved) return null
      if (operation.foreground.status === 'succeeded' && typeof deps.onForegroundCompacted === 'function') {
        void Promise.resolve(deps.onForegroundCompacted(initial.sessionId)).catch(() => {})
      }
      return operation
    } finally { reserved.delete(initial.id) }
  }
  async function interruptedOperation(operation, message) {
    const next = structuredClone(operation)
    const sides = ['foreground', ...TIMELINE_MEMBERS].filter(side => next[side])
    for (const side of sides) {
      const target = next[side + 'SessionId']
      if (!target || ['succeeded', 'skipped', 'failed'].includes(next[side].status)) continue
      if (next[side].status === 'dispatching' && typeof deps.recover === 'function') {
        try {
          if (await deps.recover(target, next[side].before) === 'succeeded') {
            const after = await deps.checkpoint?.(target).catch(() => undefined)
            next[side] = { status: 'succeeded', ...(after !== undefined ? { after } : {}), message: '已从原生压缩记录恢复' }
            continue
          }
        } catch (error) {
          next[side] = { status: 'failed', message: compactionFailureMessage(error) }
          continue
        }
        next[side] = { status: 'failed', message: '上次压缩结果未确认，请检查会话后手动重试' }
      } else next[side] = { status: 'failed', message }
    }
    const success = side => ['succeeded', 'skipped'].includes(next[side].status)
    next.status = sides.every(success) ? 'completed' : sides.some(side => next[side].status === 'succeeded') ? 'partial' : 'failed'
    next.completedAt = Date.now()
    return next
  }
  async function recordForeground(sessionId) {
    const chat = await (deps.readState || deps.readChat)(sessionId)
    if (!chat) return
    const policyKey = JSON.stringify(contextCompactionPolicy(await deps.policy()).foreground)
    await save(chat.id, old => ({ ...old, sessionId, branch: chat.timeline?.branchId || '', policyKey, baseline: storyRoundKeys(chat),
      ...(old.operation?.status === 'completed' ? { operation: null, warning: '' } : {}) }))
  }
  async function recordBackground(sessionId) {
    const chat = await (deps.readState || deps.readChat)(sessionId)
    if (!chat) return
    const backgroundPolicyKey = JSON.stringify(contextCompactionPolicy(await deps.policy()).background)
    const rounds = storyRoundKeys(chat)
    await save(chat.id, old => ({ ...old, backgroundPolicyKey, backgroundBaseline: rounds }))
  }
  // Reconcile durable compaction operations orphaned by a prior process crash/restart
  // so they cannot leave auto-choices or compaction locks blocked under manual policy.
  async function recoverOrphaned(chatIds, { startedBefore, prefetched, shouldYield, isCancelled } = {}) {
    const readMeta = deps.readMetadataById
    if (typeof readMeta !== 'function') return 0
    let recovered = 0
    for (const chatId of chatIds || []) {
      if (isCancelled?.()) return recovered
      if (shouldYield?.()) {
        await new Promise(resolve => { const t = setTimeout(resolve, 60); t.unref?.() })
        if (isCancelled?.()) return recovered
      }
      if (!chatId || jobs.has(chatId) || reserved.has(chatId)) continue
      try {
        const cached = prefetched?.get?.(chatId)
        if (cached && cached.contextCompaction?.operation?.status !== 'running') continue
        const chat = await readMeta(chatId)
        const op = chat?.contextCompaction?.operation
        if (!op || op.status !== 'running') continue
        if (Number(startedBefore) > 0 && Number(op.startedAt) >= Number(startedBefore)) continue
        if (await discardForeignOperation(chat) !== chat) { recovered++; continue }
        const nextOp = await interruptedOperation(op, '宿主重启中断了本次上下文压缩')
        const sides = ['foreground', ...TIMELINE_MEMBERS].filter(side => nextOp[side])
        const failures = sides.filter(side => nextOp[side].status === 'failed')
          .map(side => `${side === 'foreground' ? '前台' : side === 'background' ? '后台' : '后台' + memberName(side)}：${nextOp[side].message}`).join('；')
        const warning = nextOp.status === 'completed' ? '' : `上下文压缩未全部完成。${failures} 请根据具体原因处理。`
        await save(chatId, old => {
          if (old.operation?.id !== op.id || old.operation?.status !== 'running') return old
          return {
            ...old,
            operation: structuredClone(nextOp),
            ...(nextOp.foreground?.status === 'succeeded' && nextOp.rounds ? { baseline: nextOp.rounds } : {}),
            ...(nextOp.background?.status === 'succeeded' && nextOp.rounds ? { backgroundBaseline: nextOp.rounds } : {}),
            warning
          }
        })
        recovered++
      } catch (error) {
        console.warn('dsh-tavern: 恢复孤儿上下文压缩失败', chatId, error?.message || error)
      }
    }
    return recovered
  }
  return { run, blocked, recordForeground, recordBackground, recoverOrphaned }
}

// Ephemeron storage lets a policy and its closures die with their engine even
// while plugin teardown still retains the returned disposer.
const installedPolicies = new WeakMap()
const installedPolicy = Symbol('tavern-compaction-policy')
function policyDisposer(reference, token) {
  return () => {
    const engine = reference.deref()
    const policies = engine && installedPolicies.get(engine)
    const policy = policies?.get(token)
    if (!policy) return
    if (engine.compactIfNeeded === policy.routed) engine.compactIfNeeded = policy.original
    if (policy.region && engine.compactRegion === policy.region) engine.compactRegion = policy.originalRegion
    if (policy.manual && engine.compactNow === policy.manual) engine.compactNow = policy.originalNow
    if (policy.pressure && engine.compactPressure === policy.pressure) engine.compactPressure = policy.originalPressure
    if (policy.summary && engine.summarize === policy.summary) engine.summarize = policy.originalSummary
    policies.delete(token)
    if (!policies.size) installedPolicies.delete(engine)
  }
}

/** Scope native automatic policy to bound Tavern sessions; other agents keep their host policy. */
export function installCompactionPolicy(engine, handler, { beforeRegion, selectRegion, compactNow, compactPressure, summarize } = {}) {
  if (!engine || typeof engine.compactIfNeeded !== 'function') throw new Error('当前 DSH 缺少自动压缩策略接口，请检查宿主版本')
  const original = engine.compactIfNeeded, originalRegion = engine.compactRegion, originalNow = engine.compactNow, originalPressure = engine.compactPressure
  // Cordis can return different proxies for one service; the installed function is shared.
  if (original[installedPolicy]) return
  const manual = compactNow && function (agent, signal, sourceCommandId) {
    return compactNow(originalNow, agent, signal, sourceCommandId)
  }
  if (manual) engine.compactNow = manual
  const pressure = compactPressure && typeof originalPressure === 'function' && function (agent, proposedHeader, signal, modelSwitch, ...rest) {
    return compactPressure(originalPressure, agent, proposedHeader, signal, modelSwitch, ...rest)
  }
  if (pressure) engine.compactPressure = pressure
  const originalSummary = engine.summarize
  const summary = summarize && typeof originalSummary === 'function' && function (input, agent, signal) {
    return summarize(this, originalSummary, input, agent, signal)
  }
  if (summary) engine.summarize = summary
  if ((beforeRegion || selectRegion) && typeof originalRegion !== 'function') throw new Error('当前 DSH 缺少压缩区间保护接口')
  const region = (beforeRegion || selectRegion) && async function (start, end, agent, signal) {
    const selected = selectRegion ? await selectRegion(agent, { start, end }, signal) : { start, end }
    if (!selected) return null
    await beforeRegion?.(agent, signal)
    signal?.throwIfAborted()
    return originalRegion.call(this, selected.start, selected.end, agent, signal)
  }
  if (region) engine.compactRegion = region
  async function routed(agent, trigger, signal) {
    return handler(agent, trigger, signal, () => original.call(this, agent, trigger, signal), () => original.call(this, agent, 'context-overflow', signal))
  }
  routed[installedPolicy] = true
  engine.compactIfNeeded = routed
  let policies = installedPolicies.get(engine)
  if (!policies) installedPolicies.set(engine, policies = new Map())
  const token = Symbol('compaction-policy')
  policies.set(token, { original, routed, originalRegion, region, originalNow, manual, originalPressure, pressure, originalSummary, summary })
  return policyDisposer(new WeakRef(engine), token)
}
