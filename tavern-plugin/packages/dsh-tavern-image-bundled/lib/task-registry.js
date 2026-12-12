import { randomUUID } from 'node:crypto'
import { editableJobPrompt } from './planner.js'

export function taskLogText(value) {
  const text = String(value ?? '')
  return text.length > 24000 ? { text: text.slice(0, 24000), truncated: true, chars: text.length } : text
}

// The task registry owns cancellation and diagnostics. Jobs stay in the runtime.
export function createTaskRegistry({ logger, diag, getJob, publicJob }) {
  // 浏览器半边发回来的执行报告（诊断用：前端到底跑没跑、错在哪）
  const clientReports = []
  // 高频上报（每条消息渲染都会来一次）不写日志，只在有意义的阶段写
  const QUIET_STAGES = new Set(['renderer-takeover', 'host-plans-query', 'bundle-evaluated', 'seat-registered'])
  function addClientReport(entry) {
    const stage = String(entry?.stage ?? '')
    const isFail = /-fail$/.test(stage)
    clientReports.push(entry)
    if (clientReports.length > 40) clientReports.shift()
    // 失败类永远写日志（不受高频静音影响，也不怕被列表上限挤掉）
    if (isFail) {
      logger.warn?.('dsh-tavern-image: [client-fail] ' + stage + ' ' + JSON.stringify(entry.data ?? {}).slice(0, 900))
      return
    }
    if (QUIET_STAGES.has(stage)) return
    logger.info?.('dsh-tavern-image: [client] ' + stage + ' ' + JSON.stringify(entry.data ?? {}).slice(0, 400))
  }

  const tasks = new Map()
  function beginTask(kind, label) {
    const task = { id: randomUUID(), kind, label, startedAt: Date.now(), state: 'running',
      controller: new AbortController(), log: {}, jobIds: [] }
    tasks.set(task.id, task)
    if (tasks.size > 40) {
      for (const [id, item] of tasks) {
        if (tasks.size <= 40) break
        if (item.state !== 'running') tasks.delete(id)
      }
    }
    return task
  }
  function finishTask(task, error) {
    if (task.state !== 'running') return
    task.state = error ? 'failed' : 'done'
    task.error = error ? String(error?.message ?? error) : ''
    task.finishedAt = Date.now()
  }
  function cancelTask(id) {
    const task = tasks.get(String(id))
    if (!task || task.state !== 'running') return false
    task.state = 'cancelled'
    task.error = '已取消'
    task.finishedAt = Date.now()
    try { task.controller.abort(new Error('用户取消')) } catch {}
    return true
  }
  function publicTask(task) {
    return {
      id: task.id, kind: task.kind, label: task.label, state: task.state,
      startedAt: task.startedAt, finishedAt: task.finishedAt ?? null, error: task.error ?? '',
    }
  }
  function publicTasks() {
    return [...tasks.values()].slice(-20).reverse().map(publicTask)
  }
  function taskLog(id) {
    const task = tasks.get(id)
    if (!task) return null
    return diag.scrub({
      ...publicTask(task), ...task.log,
      jobs: task.jobIds.map(id => {
        const job = getJob(id)
        if (!job) return { id, state: 'unavailable' }
        const { state, error, backend, channelName, size, requestStarted, requestMayHaveSucceeded } = publicJob(job)
        return { id, state, error, backend, channelName, model: job.providerModel || job.workflowLabel || job.workflowId || '',
          size, requestStarted, requestMayHaveSucceeded, attachment: job.attachmentLog,
          plannerInput: taskLogText(job.params?.plannerInput), editablePrompt: taskLogText(editableJobPrompt(job)),
          positive: taskLogText(job.submittedPrompt || job.positive), negative: taskLogText(job.submittedNegative ?? job.negative),
          characters: job.submittedCharacters }
      }),
    })
  }

  return {
    beginTask, finishTask, cancelTask, publicTasks, taskLog,
    addClientReport, recentClientReports: () => clientReports.slice(),
  }
}
