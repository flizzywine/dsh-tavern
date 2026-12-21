import { createDurableTaskMailbox } from './durable-task-mailbox.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

// Own the candidate command lifecycle; mailbox and generator retain their data rules.
export function createCandidateTasks({ chats, generator, backgroundTasks, sessions, prepareLegacy, now = Date.now }) {
  const { read: readChat, write: writeChat, forSession: chatForSession } = chats
  const candidateGenerator = generator
  const runtimeGeneration = sessions.runtimeGeneration
  const candidateTaskJobs = new Map()
  // tasks the player stopped (the stage's wait chip). The mailbox already reads
  // 'cancelled'; the job only has to keep its model from starting and close its operation without a failure.
  const stopped = new Set()
  const taskMailbox = createDurableTaskMailbox({
    store: { readChat, writeChat, readState: chats.readState, patchChat: chats.patch },
    now,
    projectReconciledState: true,
    reconcile(chat, task) {
      if (task.kind !== 'candidate') return null
      const saved = chat.candidates
      if (saved && str(saved.requestId) === task.requestId && str(saved.messageId) === str(task.input && task.input.messageId)) {
        return { status: 'succeeded', stage: 'completed', operationId: str(saved.operationId), result: { candidates: saved }, error: '' }
      }
      const operationId = str(task.operationId)
      const operation = operationId === '' ? null : backgroundTasks.operation(chat, operationId)
      if (!operation || !operation.terminal || operation.successful) return null
      if (operation.status === 'interrupted') return { status: 'interrupted', stage: 'interrupted', error: '后台重启中断了本次候选生成' }
      if (operation.status === 'failed') return { status: 'failed', stage: 'failed', error: '候选 Agent 生成失败，请查看后台轨迹' }
      return { status: 'stale', stage: 'stale', error: '剧情状态已变化，本次候选已作废' }
    }
  })

  function scheduleCandidateTask(chatId, task) {
    const taskId = str(task && task.taskId)
    if (taskId === '' || candidateTaskJobs.has(taskId) || !(task?.status === 'queued' || task?.status === 'running' && task.stage === 'preparing')) return
    const job = Promise.resolve().then(async function () {
      let operationId = ''
      try {
        // New tasks persist their claim with submission; recovered queued tasks
        // still need to claim before preparation. No model starts before the
        // durable generating transition below.
        if (task.status === 'queued') await taskMailbox.transition(chatId, taskId, { status: 'running', stage: 'preparing', error: '' })
        const input = task.input || {}
        const prepared = await candidateGenerator.prepare({
          sessionId: input.sessionId,
          messageId: input.messageId,
          guidance: input.guidance,
          requestId: task.requestId,
          prepareCommit: (chat, operation) => taskMailbox.startInChat(chat, taskId, operation.operationId)
          // Validation/commit/publication are one durable completion, not three
          // additional whole task checkpoints on the result delivery path.
        })
        operationId = str(prepared.operationId)
        if (stopped.has(taskId)) {
          if (prepared.created !== false) await backgroundTasks.recover?.({ id: chatId }, { operationId })
          return
        }
        if (!prepared.startCommitted) await taskMailbox.transition(chatId, taskId, { status: 'running', stage: 'generating', operationId })
        if (prepared.created === false) {
          await taskMailbox.sync(chatId, { taskId })
          return
        }
        const candidates = await prepared.execute()
        await taskMailbox.transition(chatId, taskId, { status: 'succeeded', stage: 'completed', operationId, result: { candidates }, error: '' })
      } catch (error) {
        if (stopped.has(taskId)) return
        const repaired = await taskMailbox.sync(chatId, { taskId })
        if (repaired.task && repaired.task.status === 'succeeded') return
        const message = str(error && error.message || error)
        const interrupted = /restart|重启|中断|interrupted/i.test(message)
        await taskMailbox.transition(chatId, taskId, {
          status: interrupted ? 'interrupted' : 'failed',
          stage: interrupted ? 'interrupted' : 'failed',
          operationId,
          error: message || '候选生成失败'
        })
      }
    }).finally(function () { candidateTaskJobs.delete(taskId); stopped.delete(taskId) })
    candidateTaskJobs.set(taskId, job)
  }

  async function sessionSync(sessionId, selector = {}) {
    const chat = await (chats.stateForSession || chatForSession)(sessionId)
    const liveSession = sessions.isLive(str(sessionId))
    if (chat === undefined) {
      return { runtimeGeneration, liveSession, projectionRevision: 0, activity: null, mailboxVersion: 0, task: null, tasks: { candidate: null, background: null } }
    }
    const synced = await taskMailbox.sync(chat.id, selector, current => ({
      activity: backgroundTasks.activity(current), candidates: current?.regenInProgress ? null : current?.candidates
    }), chats.stateForSession ? { state: chat } : undefined)
    const { activity, candidates } = synced.projection
    let task = synced.task
    // The mailbox keeps completed requests for replay. The live composer should
    // only show a successful task while its batch still belongs to the save.
    const latestCandidate = str(selector.kind) === 'candidate' && !str(selector.requestId) && !str(selector.taskId)
    if (latestCandidate && task?.status === 'succeeded' && task.requestId !== str(candidates?.requestId)) task = null
    if (task === null && latestCandidate && candidates && typeof candidates === 'object') {
      task = {
        taskId: 'legacy-' + str(candidates.operationId || candidates.requestId),
        requestId: str(candidates.requestId), kind: 'candidate', status: 'succeeded', stage: 'completed', busy: false, terminal: true,
        input: { sessionId: str(sessionId), messageId: str(candidates.messageId), guidance: '' },
        operationId: str(candidates.operationId), result: { candidates }, error: '', version: 0,
        createdAt: Number(candidates.generatedAt) || 0, updatedAt: Number(candidates.generatedAt) || 0
      }
    }
    const backgroundTask = activity.operationId === '' ? null : {
      taskId: activity.operationId,
      requestId: '',
      kind: activity.role || 'background',
      status: activity.phase === 'pending' ? 'queued' : (activity.phase === 'running' ? 'running' : (activity.phase === 'failed' ? 'failed' : 'succeeded')),
      stage: activity.role || activity.phase,
      busy: activity.busy === true,
      terminal: activity.phase !== 'pending' && activity.phase !== 'running',
      input: { basedOn: activity.basedOn || null },
      operationId: activity.operationId,
      result: null,
      error: '',
      version: Number(activity.updatedAt) || 0,
      createdAt: 0,
      updatedAt: Number(activity.updatedAt) || 0
    }
    return {
      runtimeGeneration,
      liveSession,
      chatId: str(chat.id),
      storageRevision: Number(chat._storageRevision) || 0,
      requestMode: chat.requestMode === 'sillytavern' ? 'sillytavern' : 'dsh',
      cardPath: str(chat.cardPath),
      cardName: str(chat.cardName),
      projectionRevision: await sessions.projectionRevision(chat.cardPath),
      activity,
      mailboxVersion: synced.mailboxVersion,
      task,
      tasks: { candidate: task, background: backgroundTask }
    }
  }

  async function submitCandidateTask(args = {}) {
    const sessionId = str(args.sessionId)
    const chat = await (chats.stateForSession || chatForSession)(sessionId)
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    const messageId = str(args.messageId)
    const guidance = str(args.guidance).trim().slice(0, 600)
    const task = await taskMailbox.submit(chat.id, {
      requestId: args.requestId,
      kind: 'candidate',
      startImmediately: true,
      stage: 'preparing',
      matchActive(active) {
        return str(active?.input?.sessionId) === sessionId &&
          str(active?.input?.messageId) === messageId &&
          str(active?.input?.guidance) === guidance
      },
      input: {
        sessionId,
        messageId,
        guidance
      }
    })
    scheduleCandidateTask(chat.id, task)
    return await sessionSync(sessionId, { taskId: task.taskId, kind: 'candidate' })
  }

  // The player stops this reply's choices: the task ends 'cancelled' at once (the end panel offers 生成选项 again, not an
  // error). Returns the operation to interrupt when its model already runs; a task still preparing (e.g. waiting for
  // the settlement) never starts it. A task that already ended is left as it is.
  async function cancelCandidateTask(args = {}) {
    const sessionId = str(args.sessionId)
    const chat = await (chats.stateForSession || chatForSession)(sessionId)
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    const taskId = str(args.taskId)
    const { task } = await taskMailbox.sync(chat.id, { taskId })
    let operationId = ''
    if (task && task.kind === 'candidate' && !task.terminal) {
      if (candidateTaskJobs.has(taskId)) stopped.add(taskId)
      await taskMailbox.transition(chat.id, taskId, { status: 'cancelled', stage: 'cancelled', error: '' })
      operationId = str(task.operationId)
    }
    return { chatId: str(chat.id), operationId, sync: await sessionSync(sessionId, { taskId, kind: 'candidate' }) }
  }

  async function startLegacy(args = {}) {
    const choiceChat = await chatForSession(args && args.sessionId)
    if (choiceChat === undefined) throw new Error('当前会话没有绑定人物卡')
    if (!await prepareLegacy(args && args.sessionId)) return { preparing: true }
    const prepared = await candidateGenerator.prepare({
      sessionId: args && args.sessionId,
      messageId: args && args.messageId,
      guidance: args && args.guidance,
      requestId: args && args.requestId
    })
    if (prepared.created !== false) {
      setTimeout(function () {
        void prepared.execute().catch(function () {})
      }, 0)
    }
    return { operationId: prepared.operationId, basedOn: prepared.basedOn }
  }

  async function recover(chatIds, options = {}) {
    const { prefetched, shouldYield, isCancelled, ...mailboxOptions } = options || {}
    for (const chatId of chatIds || []) {
      if (isCancelled?.()) return
      if (shouldYield?.()) {
        await new Promise(resolve => { const t = setTimeout(resolve, 60); t.unref?.() })
        if (isCancelled?.()) return
      }
      const cached = prefetched?.get?.(chatId)
      const recovered = await taskMailbox.recover(chatId, cached ? { ...mailboxOptions, prefetchedState: cached } : mailboxOptions)
      for (const task of recovered.tasks) {
        if (task.kind === 'candidate' && task.status === 'queued') scheduleCandidateTask(chatId, task)
      }
    }
  }

  return Object.freeze({ submit: submitCandidateTask, cancel: cancelCandidateTask, sync: sessionSync, recover, startLegacy })
}
