import { limitConcurrency } from './concurrency.js'
import { readLimited } from './http/read-limited.js'
import { isBlankImage } from './image-output.js'
import { randomInt, randomUUID } from 'node:crypto'
import { comfyHeaders, createComfyClient } from './comfy-client.js'

const BLANK_RETRIES = 2

export function createJobMonitor({
  config, jobs, monitored, imageQueue, referenceStore, saveResult, trackJobWork, persistJobs,
  logger, diag, endpointOf, unsubmittedError,
}) {
  const shutdown = new AbortController()
  const { comfyProgress, blankRetry, submitWorkflow, submitToComfy, comfyJson, queueBatch, readComfyQueue } = createComfyClient({
    config, referenceStore, diag, logger, endpointOf, persistJobs, unsubmittedError, shutdown: shutdown.signal,
    onComplete: (job, promptId) => refresh(job, { comfyCompletionId: promptId }).catch(() => {}),
  })
  let disposed = false
  const pollComfy = limitConcurrency(3)
  const comfyRefreshes = new WeakMap()
  const cancelledRecoveries = new WeakMap()

  function recoverCancelledJob(job) {
    if (cancelledRecoveries.has(job)) return cancelledRecoveries.get(job)
    const pending = (async () => {
      await (comfyRefreshes.get(job)?.promise ?? job.refreshing ?? job.runningPromise)
      if (disposed || job.state !== 'cancelled' || jobs.get(job.id) !== job) return
      if (!(job.comfyId || (imageQueue.resumableChannelForJob(job) && job.providerTaskId))) {
        throw new Error('这个渠道没有可查询的平台任务号；请到生图平台检查结果，未重新提交')
      }
      const snapshot = { ...job, state: 'uncertain', error: undefined, controller: new AbortController(), refreshing: null, queryAt: 0 }
      await refresh(snapshot, { recoverOnly: true, signal: shutdown.signal })
      if (disposed || job.state !== 'cancelled' || jobs.get(job.id) !== job) return
      if (['done', 'failed'].includes(snapshot.state)) {
        const { controller, refreshing, ...result } = snapshot
        Object.assign(job, result, { cancelMayHaveContinued: false })
      } else {
        job.error = snapshot.error || '平台任务仍未完成；本地保持取消状态，可以稍后重新查询'
      }
      await persistJobs()
    })().finally(() => cancelledRecoveries.delete(job))
    cancelledRecoveries.set(job, pending)
    return trackJobWork(pending)
  }
  async function refresh(job, options = {}) {
    // The client-selected prompt_id is stored before POST so a lost response
    // can be recovered. Do not query it until submission has settled: an
    // empty queue during an in-flight POST is not evidence of a lost task.
    if (disposed || job.submitting === true) return
    // Only an explicit recovery may inspect a locally cancelled task. Keep
    // normal polling cancelled, and never create a new provider request.
    if (job.state === 'cancelled' && options.recoverCancelled === true) return recoverCancelledJob(job)
    if (['done', 'failed', 'cancelled'].includes(job.state)) return
    if (job.state === 'uncertain' && job.providerTaskId && !job.comfyId) return imageQueue.resumeJob(job, options)
    // 没有 ComfyUI 作业号的记录（老数据，或提交还没返回就重载了）不能去查：
    // /history/null 会 404，下面的 catch 会把这条作业误判成 failed。
    if (!job.comfyId) return
    if (!job.comfyEndpoint || endpointOf(config.comfyUrl) !== job.comfyEndpoint) {
      const error = '原 ComfyUI 地址已变化；请恢复原地址后重查，或到平台手动检查'
      if (job.error !== error || job.state !== 'uncertain') {
        Object.assign(job, { state: 'uncertain', requestMayHaveSucceeded: true, error })
        if (!options.recoverOnly) persistJobs()
      }
      return
    }
    const completionId = options.comfyCompletionId
    if (completionId && (job.comfyId !== completionId || jobs.get(job.id) !== job || job.controller?.signal.aborted)) return
    const inFlight = comfyRefreshes.get(job)
    if (inFlight) {
      if (!completionId || inFlight.completionId === completionId) return inFlight.promise
      job.comfyCompletionId = completionId
      if (inFlight.followUpId !== completionId) {
        inFlight.followUpId = completionId
        inFlight.followUp = inFlight.promise.then(() => refresh(job, options))
      }
      return inFlight.followUp
    }
    const now = Date.now()
    if (!completionId && now - (job.queryAt ?? 0) < config.queryThrottleMs) return
    job.queryAt = now
    if (completionId) job.comfyCompletionId = completionId
    const batch = queueBatch()
    const task = { completionId }
    task.promise = trackJobWork(pollComfy(async () => {
      const { comfyId } = job
      const signal = job.controller ? AbortSignal.any([job.controller.signal, shutdown.signal]) : shutdown.signal
      const stopped = () => disposed || signal?.aborted || job.state === 'cancelled' || !jobs.has(job.id)
      if (stopped() || ['done', 'failed'].includes(job.state) || (completionId && comfyId !== completionId)) return
      // Keep history, queue and image download on the same server even if settings change.
      const connection = Object.fromEntries(['comfyUrl', 'comfyAuthMode', 'comfyAuthToken', 'comfyAuthUser', 'comfyAuthPass'].map(key => [key, config[key]]))
      if (endpointOf(connection.comfyUrl) !== job.comfyEndpoint) return
      const completionPending = () => job.comfyCompletionId === comfyId
      const durableFields = ['state', 'error', 'comfyId', 'requestMayHaveSucceeded']
      const before = durableFields.map(key => job[key])
      try {
        let history = null
        try { history = await comfyJson(`/history/${encodeURIComponent(comfyId)}`, { signal }, connection) }
        catch (error) { if (error.statusCode !== 404) throw error }
        if (stopped()) return
        const hit = history?.[comfyId]
        if (hit) {
          if (hit.status?.status_str === 'error') {
            job.state = 'failed'
            job.requestMayHaveSucceeded = false
            // 把 ComfyUI 返回的具体错误带上（例如显存不足、显卡掉线），不用再去翻控制台。
            const failure = (hit.status?.messages ?? []).find(m => Array.isArray(m) && m[0] === 'execution_error')?.[1] ?? {}
            const detail = [failure.node_type, String(failure.exception_message ?? '').trim()].filter(Boolean).join('：').slice(0, 300)
            const hint = /DEVICE_LOST|OUT_OF_DEVICE_MEMORY|out of memory/i.test(detail) ? '（显卡掉线或显存不足，请重启 ComfyUI）' : ''
            job.error = 'ComfyUI 执行失败' + (detail ? '：' + detail : '，请检查服务器日志与工作流节点') + hint
            blankRetry.delete(job)
            logger.warn?.(`dsh-tavern-image: 作业 ${job.id.slice(0, 8)} ${job.error}`)
            return
          }
          if (hit.status?.completed || hit.status?.status_str === 'success') {
            const images = hit.outputs?.[job.outputNode]?.images
            if (!Array.isArray(images) || !images.length) {
              if (completionPending()) return
              job.state = 'failed'
              job.requestMayHaveSucceeded = false
              job.error = '工作流没有在指定输出节点返回图片'
              blankRetry.delete(job)
              return
            }
            const image = images[0]
            const params = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? '', type: image.type ?? 'output' })
            const timeoutSignal = AbortSignal.timeout(120000)
            const response = await fetch(`${connection.comfyUrl}/view?${params}`, {
              signal: AbortSignal.any([signal, timeoutSignal]), headers: comfyHeaders(connection),
            })
            if (!response.ok) {
              await response.body?.cancel().catch(() => {})
              throw new Error(`ComfyUI /view → HTTP ${response.status}`)
            }
            const bytes = await readLimited(response, config.maxImageBytes)
            if (stopped()) return
            if (!bytes.byteLength) throw new Error('ComfyUI 返回了空图片')
            const sourceType = response.headers.get('content-type')?.split(';')[0] || (/\.jpe?g$/i.test(image.filename) ? 'image/jpeg' : 'image/png')
            // bf16 / fp16 在部分显卡上偶尔数值溢出，ComfyUI 照常返回一张纯黑图。换个种子重画（不改计算精度）。
            if (job.params?.assetBackground !== 'transparent' && isBlankImage(bytes)) {
              const retry = options.recoverOnly ? null : blankRetry.get(job)
              if (retry && (job.blankRetries ?? 0) < BLANK_RETRIES && !job.controller?.signal?.aborted) {
                job.blankRetries = (job.blankRetries ?? 0) + 1
                const prompt = structuredClone(retry.prompt)
                const seed = randomInt(0, 2 ** 32)
                for (const b of retry.seedBindings) { const n = prompt[b.node]; if (n && Object.hasOwn(n.inputs ?? {}, b.input)) n.inputs[b.input] = seed }
                // 只换种子，不改计算精度：显存里还占着 bf16 模型时再切 fp32，Arc B580 实测会显卡掉线（DEVICE_LOST）。
                logger.warn?.(`dsh-tavern-image: 作业 ${job.id.slice(0, 8)} 出了全黑图，换种子重画（第 ${job.blankRetries} 次）`)
                diag.recordJob(job.id, 'blank-image-retry', { attempt: job.blankRetries, oldSeed: job.seed, seed })
                job.seed = seed
                if (job.comfyRecipe) job.comfyRecipe = { ...job.comfyRecipe, graph: prompt, seed }
                job.comfyId = randomUUID()
                job.state = 'pending'
                job.percent = 0
                job.submitting = true
                job.requestStarted = false
                job.requestMayHaveSucceeded = false
                try {
                  job.comfyId = await submitToComfy({ prompt }, job)
                  if (!stopped()) job.error = undefined
                } catch (error) {
                  if (!stopped()) {
                    job.requestMayHaveSucceeded = error.requestMayHaveSucceeded === true
                    job.state = job.requestMayHaveSucceeded ? 'uncertain' : 'failed'
                    job.error = (error?.message ?? String(error)) + (job.requestMayHaveSucceeded ? '；请在 ComfyUI 检查任务，未自动重试' : '')
                  }
                } finally {
                  job.submitting = false
                  comfyProgress.flushCompletion(job)
                }
                return
              }
              blankRetry.delete(job)
              job.state = 'failed'
              job.requestMayHaveSucceeded = false
              job.error = '换了 ' + ((job.blankRetries ?? 0) + 1) + ' 个种子都是全黑图片：多半不是种子的问题，而是模型某一步的计算精度在溢出（常见于 fp16 的文本编码器或 U-Net）。请在 ComfyUI 启动参数里把文本编码器和 U-Net 精度设为 bf16、VAE 设为 fp32，然后重启 ComfyUI 再重画；不要在 bf16 模型已加载时切到 fp32 工作流（部分显卡会因此掉线）'
              return
            }
            const output = await saveResult(job, { bytes, mediaType: sourceType }, { signal, stopped })
            if (!output) return
            blankRetry.delete(job)
            diag.recordJob(job.id, 'job-done', { mediaType: job.mediaType, bytes: job.byteLength, seed: job.seed, durationMs: job.completedAt - job.createdAt })
            logger.info?.(`dsh-tavern-image: 作业 ${job.id.slice(0, 8)} 完成（${job.workflowId}，${output.bytes.byteLength} 字节，seed ${job.seed}）`)
            return
          }
        }
        // Completion can precede the history write. Leave the job active for normal polling.
        if (completionPending()) return
        const queue = await readComfyQueue(connection, batch)
        if (stopped()) return
        const position = queue.positions.get(comfyId) ?? -1
        const active = queue.running.has(comfyId)
        if (active || position >= 0) {
          if (job.state === 'uncertain') job.error = undefined
          Object.assign(job, { state: active ? 'running' : 'pending', queuePosition: active ? 0 : position,
            queuedCount: queue.queuedCount, requestMayHaveSucceeded: false })
        } else if (!completionPending()) {
          job.state = 'uncertain'
          job.requestMayHaveSucceeded = true
          job.error = 'ComfyUI 未在历史或队列中确认此作业号；继续只读检查，未自动重试'
        }
      } catch (error) {
        if (!stopped() && !completionPending()) {
          job.state = 'uncertain'
          job.requestMayHaveSucceeded = true
          job.error = (error?.message ?? String(error)) + '；不能确认 ComfyUI 是否仍在处理，未自动重试'
        }
      } finally {
        if (!options.recoverOnly && jobs.has(job.id) && durableFields.some((key, index) => job[key] !== before[index])) persistJobs()
      }
    }).finally(() => {
      comfyRefreshes.delete(job)
      if (completionId && job.comfyCompletionId === completionId) delete job.comfyCompletionId
    }))
    comfyRefreshes.set(job, task)
    return task.promise
  }

  // Poll unresolved jobs even while the control panel is closed.
  const timer = setInterval(() => {
    if (comfyProgress.active) {
      comfyProgress.sweep(endpointOf(config.comfyUrl), job => jobs.get(job.id) === job && (job.submitting || job.state === 'pending' || job.state === 'running'))
    }
    for (const job of monitored) {
      if (jobs.get(job.id) !== job || ['done', 'failed', 'cancelled'].includes(job.state)) monitored.delete(job)
      else if (job.comfyId || job.providerTaskId) refresh(job).catch(() => {})
    }
  }, 3000)
  timer.unref?.()

  function dispose() {
    disposed = true
    clearInterval(timer)
    shutdown.abort()
    comfyProgress.dispose()
  }
  return { refresh, submitWorkflow, dispose }
}
