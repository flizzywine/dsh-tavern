import { createComfyProgress } from './comfy-progress.js'
import { randomUUID } from 'node:crypto'
import { applyComfyReferenceImages } from './comfy-reference-images.js'

export function comfyHeaders(config) {
  const mode = String(config?.comfyAuthMode ?? 'none')
  if (mode === 'bearer' && config?.comfyAuthToken) return { authorization: 'Bearer ' + String(config.comfyAuthToken) }
  if (mode === 'basic' && config?.comfyAuthUser) {
    const raw = String(config.comfyAuthUser) + ':' + String(config.comfyAuthPass ?? '')
    return { authorization: 'Basic ' + Buffer.from(raw, 'utf8').toString('base64') }
  }
  return {}
}

// One queue snapshot for each burst of status requests. Queries that arrive
// after this turn get fresh results even when the server reports an empty queue.
function indexQueue(queue) {
  const running = new Set(), positions = new Map()
  const pending = Array.isArray(queue?.queue_pending) ? queue.queue_pending : []
  for (const item of Array.isArray(queue?.queue_running) ? queue.queue_running : []) {
    if (Array.isArray(item)) running.add(item[1])
  }
  pending.forEach((item, index) => {
    if (Array.isArray(item) && !positions.has(item[1])) positions.set(item[1], index)
  })
  return { running, positions, queuedCount: pending.length }
}

export function createComfyClient({
  config, referenceStore, diag, logger, endpointOf, persistJobs, onComplete, unsubmittedError, shutdown,
}) {
  const comfyProgress = createComfyProgress({ onComplete })
  const blankRetry = new WeakMap()
  const queueReads = new Map()
  let currentBatch

  function queueBatch() {
    if (!currentBatch) {
      currentBatch = new Map()
      queueMicrotask(() => { currentBatch = null })
    }
    return currentBatch
  }

  function readComfyQueue(connection, batch) {
    const key = JSON.stringify([connection.comfyUrl, comfyHeaders(connection)])
    if (batch.has(key)) return batch.get(key)
    let pending = queueReads.get(key)
    if (!pending) {
      pending = comfyJson('/queue', undefined, connection).then(indexQueue).finally(() => queueReads.delete(key))
      queueReads.set(key, pending)
    }
    batch.set(key, pending)
    return pending
  }

  async function comfyJson(pathname, init, connection = config) {
    const signals = [shutdown, AbortSignal.timeout(30000)]
    if (init?.signal) signals.push(init.signal)
    const response = await fetch(`${connection.comfyUrl}${pathname}`, {
      ...init,
      headers: Object.assign({}, init?.headers ?? {}, comfyHeaders(connection)),
      signal: AbortSignal.any(signals),
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      const error = new Error(`ComfyUI ${pathname} → HTTP ${response.status}${text ? `：${text.slice(0, 300)}` : ''}`)
      error.statusCode = response.status
      throw error
    }
    return response.json()
  }

  async function uploadComfyReference(reference, job, index) {
    assertComfyEndpoint(job)
    const image = await referenceStore.read(reference.image)
    job.controller.signal.throwIfAborted()
    assertComfyEndpoint(job)
    const extension = ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[image.mediaType] || 'png'
    const form = new FormData()
    form.append('image', new Blob([image.data], { type: image.mediaType }), `dsh-reference-${job.comfyId}-${index + 1}.${extension}`)
    form.append('type', 'input')
    form.append('overwrite', 'false')
    const signal = AbortSignal.any([job.controller.signal, shutdown, AbortSignal.timeout(30000)])
    let response
    try {
      response = await fetch(`${config.comfyUrl}/upload/image`, { method: 'POST', headers: comfyHeaders(config), body: form, signal })
    } catch (error) {
      if (job.controller.signal.aborted) throw job.controller.signal.reason ?? error
      throw unsubmittedError(`ComfyUI 第 ${index + 1} 张参考图上传失败；未提交 workflow`)
    }
    if (!response.ok) throw unsubmittedError(`ComfyUI 第 ${index + 1} 张参考图上传失败（HTTP ${response.status}）；未提交 workflow`)
    const uploaded = await response.json().catch(() => null)
    const name = typeof uploaded?.name === 'string' ? uploaded.name : ''
    const subfolder = typeof uploaded?.subfolder === 'string' ? uploaded.subfolder : ''
    if (!name || name.includes('..') || name.startsWith('/') || subfolder.includes('..') || subfolder.startsWith('/')) {
      throw unsubmittedError(`ComfyUI 第 ${index + 1} 张参考图上传响应无效；未提交 workflow`)
    }
    return subfolder ? `${subfolder.replace(/\\/g, '/')}/${name}` : name
  }

  function assertComfyEndpoint(job) {
    shutdown.throwIfAborted()
    if (!job?.comfyEndpoint || endpointOf(config.comfyUrl) !== job.comfyEndpoint) {
      throw unsubmittedError('ComfyUI 地址在提交期间发生变化；已停止发送，请确认服务器后重新提交')
    }
  }

  async function submitToComfy(compiled, job) {
    let result
    let promptPostStarted = false
    try {
      job.controller.signal.throwIfAborted()
      assertComfyEndpoint(job)
      job.requestStarted = true
      await persistJobs({ required: true })
      job.controller.signal.throwIfAborted()
      assertComfyEndpoint(job)
      const clientId = job.gameId && job.turn && job.textVersion
        ? comfyProgress.watch(job.comfyEndpoint, comfyHeaders(config), job)
        : undefined
      const requestBody = JSON.stringify({ prompt: compiled.prompt, prompt_id: job.comfyId, client_id: clientId ?? randomUUID() })
      diag.recordJob(job?.id, 'comfy-request', { method: 'POST', path: '/prompt', body: diag.text(requestBody) })
      promptPostStarted = true
      result = await comfyJson('/prompt', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: requestBody,
        signal: job?.controller?.signal,
      })
      diag.recordJob(job?.id, 'comfy-accepted', { promptId: result?.prompt_id ?? null, number: result?.number ?? null })
    } catch (error) {
      if (!promptPostStarted) {
        job.requestStarted = false
        error.submissionNotStarted = true
        error.requestMayHaveSucceeded = false
      }
      diag.recordJob(job?.id, 'comfy-request-error', { message: String(error?.message ?? error), code: error?.cause?.code ?? null })
      // Node may report localhost's IPv4/IPv6 attempts as an AggregateError.
      // Treat the POST as unsent only when every underlying transport error
      // proves that a connection was never established. Resets/timeouts stay
      // ambiguous because ComfyUI may already have accepted the prompt.
      const codes = []
      let unknownLeaf = false
      const visitCause = (cause, seen = new Set()) => {
        if (!cause || typeof cause !== 'object') { unknownLeaf = true; return }
        if (seen.has(cause)) return
        seen.add(cause)
        if (typeof cause.code === 'string') codes.push(cause.code)
        const children = [ ...(Array.isArray(cause.errors) ? cause.errors : []), ...(cause.cause ? [cause.cause] : []) ]
        if (!children.length && typeof cause.code !== 'string') unknownLeaf = true
        for (const nested of children) visitCause(nested, seen)
      }
      visitCause(error?.cause)
      const definitelyPreConnect = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])
      const connectionDefinitelyNotEstablished = codes.length > 0 && !unknownLeaf && codes.every(code => definitelyPreConnect.has(code))
      error.requestMayHaveSucceeded = !promptPostStarted ? false : connectionDefinitelyNotEstablished
        ? false
        : error.statusCode === undefined || error.statusCode >= 500
      throw error
    }
    if (result?.error) {
      const detail = JSON.stringify(result.error).slice(0, 600)
      throw new Error(`ComfyUI 拒绝了这个工作流：${detail}`)
    }
    if (!result?.prompt_id) {
      const error = new Error('ComfyUI 提交响应未返回 prompt_id；请检查 ComfyUI 队列，未自动重试')
      error.requestMayHaveSucceeded = true
      throw error
    }
    comfyProgress.confirm(job, result.prompt_id)
    return result.prompt_id
  }

  async function submitWorkflow({ job, workflow, compiled, referenceState, frozen }) {
    try {
      job.submitting = true
      job.requestStarted = false
      if (referenceState) {
        await persistJobs({ required: true })
        assertComfyEndpoint(job)
        applyComfyReferenceImages(workflow, referenceState.references.map((_, index) => `reference-${index + 1}.png`))
        const imageNames = []
        for (let index = 0; index < referenceState.references.length; index++) {
          imageNames.push(await uploadComfyReference(referenceState.references[index], job, index))
          job.controller.signal.throwIfAborted()
        }
        const patched = applyComfyReferenceImages({ ...workflow, prompt: compiled.prompt }, imageNames)
        compiled.prompt = patched.prompt
      }
      if (compiled?.prompt && !frozen) blankRetry.set(job, { prompt: compiled.prompt, seedBindings: workflow?.bindings?.seed ?? [] })
      job.comfyId = await submitToComfy(compiled, job)
      if (job.controller.signal.aborted || job.state === 'cancelled') {
        job.state = 'cancelled'
        job.cancelMayHaveContinued = true
        job.error = '本地已停止等待；ComfyUI 中已提交的任务仍可能继续生成'
      } else {
        job.requestMayHaveSucceeded = false
      }
      logger.info?.(`dsh-tavern-image: 已提交 ${job.id.slice(0, 8)}（${workflow.id}${compiled.size ? `，${compiled.size.width}x${compiled.size.height}` : ''}，seed ${compiled.seed}${compiled.hits.length ? `，人物库 ${compiled.hits.join('/')}` : ''}）`)
    } catch (error) {
      job.requestMayHaveSucceeded = error.requestMayHaveSucceeded === true
      if (job.controller.signal.aborted || job.state === 'cancelled') {
        job.state = 'cancelled'
        job.cancelMayHaveContinued = job.requestMayHaveSucceeded || job.requestStarted
        job.error = job.cancelMayHaveContinued ? '本地已停止等待；ComfyUI 请求可能已提交，任务仍可能继续生成' : '已取消'
      } else {
        job.state = job.requestMayHaveSucceeded ? 'uncertain' : 'failed'
        job.error = (error?.message ?? String(error)) + (job.requestMayHaveSucceeded ? '；请在 ComfyUI 检查任务，未自动重试' : '')
      }
      logger.error?.(`dsh-tavern-image: 提交${job.state === 'uncertain' ? '结果不确定' : '失败'} ${job.id.slice(0, 8)}：${job.error}`)
    } finally {
      job.submitting = false
      comfyProgress.flushCompletion(job)
    }
    // 等本次提交结果写完再响应，避免重载或清理目录时最后一次写入仍在进行。
    await persistJobs()
  }

  return { comfyProgress, blankRetry, submitWorkflow, submitToComfy, comfyJson, queueBatch, readComfyQueue }
}
