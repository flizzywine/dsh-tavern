import { generateImage, supportsImageTaskResume } from './image-providers.js'
import { limitConcurrency } from './concurrency.js'
import { effectiveImageProvider } from './image-provider-capabilities.js'

export function createImageQueue({
  config, jobs, referenceStore, trackJobWork, persistJobs, saveResult, publicJob, channelEndpointOf,
  generate = generateImage,
}) {
  const waiting = new Map()
  const readReference = limitConcurrency(3)
  let running = 0
  let disposed = false

  function enqueue(item) {
    waiting.set(item.job.id, item)
    if (running >= config.imageConcurrency) persistJobs()
    drainImages()
  }

  function drainImages() {
    while (!disposed && running < config.imageConcurrency && waiting.size) {
      const item = waiting.values().next().value
      const { job } = item
      waiting.delete(job.id)
      if (job.controller.signal.aborted || !jobs.has(job.id)) continue
      running++
      job.state = 'running'
      job.requestStarted = false
      job.runningPromise = trackJobWork(run(item).finally(() => {
        delete job.runningPromise
        running--
        persistJobs()
        drainImages()
      }))
    }
  }

  async function run({ job, channel, compiled, maxImageBytes }) {
    const { signal } = job.controller
    const stopped = () => signal.aborted || !jobs.has(job.id)
    let providerCompleted = false
    try {
      // Save the frozen reference selection before any upload. The next
      // durable write marks the actual generation request immediately before POST.
      await persistJobs({ required: true })
      signal.throwIfAborted()
      if (!jobs.has(job.id)) return
      const references = await Promise.all((job.referenceSnapshot?.references ?? []).map(ref => readReference(() => {
        signal.throwIfAborted()
        return referenceStore.read(ref.image)
      })))
      signal.throwIfAborted()
      const result = await generate(channel, {
        positive: compiled.positive, negative: compiled.negative, negativePromptEnabled: compiled.negativePromptEnabled, promptMode: compiled.promptMode, seed: compiled.seed, characters: compiled.characters, references,
        width: compiled.size.width, height: compiled.size.height, explicitSize: job.params.explicitSize === true, exactSize: job.params.exactSize === true || job.params.moduleSize === true, resolutionOverride: job.params.resolutionOverride, background: job.params.assetBackground, quality: job.params.assetQuality, steps: job.params.steps, cfg: job.params.cfg,
      }, { signal, maxImageBytes, onGenerationSubmit: async () => {
        signal.throwIfAborted()
        if (!jobs.has(job.id)) throw new Error('生图任务已删除')
        job.requestStarted = true
        try { await persistJobs({ required: true }) }
        catch (error) { job.requestStarted = false; throw error }
        signal.throwIfAborted()
      }, onTask: info => {
        if (info?.provider && info?.taskId) {
          job.providerTaskId = String(info.taskId)
          job.providerTaskProvider = String(info.provider)
          return persistJobs({ required: true })
        }
      } })
      providerCompleted = true
      signal.throwIfAborted()
      if (!jobs.has(job.id)) return
      await saveChannelResult(job, result, { signal, stopped, maxOutputBytes: maxImageBytes })
      signal.throwIfAborted()
    } catch (error) {
      if (error.submissionNotStarted === true && !providerCompleted) job.requestStarted = false
      job.requestMayHaveSucceeded = providerCompleted || error.requestMayHaveSucceeded === true
      if (signal.aborted) {
        if (disposed && job.state !== 'cancelled') {
          // Host reload is not a user cancellation. Keep accepted tasks
          // recoverable by their saved ID, without resubmitting the POST.
          job.requestMayHaveSucceeded = job.requestStarted === true
          job.state = job.requestMayHaveSucceeded ? 'uncertain' : 'failed'
          job.error = job.requestMayHaveSucceeded ? '插件已卸载；平台任务仍待确认，重启后可继续查询，未重新提交' : '插件卸载中断了尚未提交的任务'
        } else {
          job.state = 'cancelled'
          job.cancelMayHaveContinued = job.requestStarted === true
          job.error = job.cancelMayHaveContinued ? '本地已停止等待；平台请求可能已提交，仍可能继续生成并产生费用' : '已取消'
        }
      } else {
        job.state = job.requestMayHaveSucceeded ? 'uncertain' : 'failed'
        job.error = (error?.message ?? '生图渠道请求失败') + (job.requestMayHaveSucceeded ? '；平台可能已接单，请先检查任务，未自动重试' : '')
      }
    }
  }

  async function saveChannelResult(job, result, options) {
    if (Number.isSafeInteger(result.seed) && result.seed >= 0) job.resultSeed = result.seed
    if (result.usage) job.usage = structuredClone(result.usage)
    await saveResult(job, result, options)
  }

  const channelForSavedJob = job => {
    const channel = config.imageChannels.find(item => item.id === job?.channelId)
    if (!channel) return null
    let provider = ''
    try { provider = effectiveImageProvider(channel) } catch { return null }
    return [job.backend, job.providerTaskProvider].filter(Boolean).includes(provider) ? channel : null
  }
  const resumableChannelForJob = job => {
    const channel = channelForSavedJob(job)
    return channel && supportsImageTaskResume(channel) ? channel : null
  }

  function resumeJob(job, options = {}) {
    if (disposed || job.refreshing) return job.refreshing
    const channel = resumableChannelForJob(job)
    if (!channel || !job.channelEndpoint || channelEndpointOf(channel) !== job.channelEndpoint) {
      const previousProvider = job.providerTaskProvider || job.backend
      const name = ({ atlascloud: 'atlas cloud（AtlasCloud）', openai: '魔搭 ModelScope', qwen: 'Qwen', anima: 'Anima（latent.moe）' })[previousProvider] || '生图'
      const error = '原 ' + name + ' 渠道地址已变化；请恢复原渠道配置后重查，或到平台手动检查'
      if (job.error !== error) {
        job.error = error
        if (!options.recoverOnly) persistJobs()
      }
      return
    }
    const now = Date.now()
    if (now - job.queryAt < config.queryThrottleMs) return
    job.queryAt = now
    job.refreshing = trackJobWork((async () => {
      const signal = options.signal ?? (job.controller ||= new AbortController()).signal
      const stopped = () => disposed || signal.aborted || job.state === 'cancelled' || !jobs.has(job.id)
      const previousError = job.error
      const previousRisk = job.requestMayHaveSucceeded
      try {
        const result = await generate(structuredClone(channel), {
          positive: job.positive, negative: job.negative,
          width: job.size?.width, height: job.size?.height,
          steps: job.params?.steps, cfg: job.params?.cfg,
        }, {
          resumeTaskId: job.providerTaskId,
          signal,
          maxImageBytes: config.maxImageBytes,
          onTask: info => {
            if (!info?.taskId || stopped()) return
            const provider = String(info.provider || job.backend)
            const taskId = String(info.taskId)
            if (taskId === job.providerTaskId && provider === job.providerTaskProvider) return
            job.providerTaskId = taskId
            job.providerTaskProvider = provider
            if (!options.recoverOnly) return persistJobs()
          },
        })
        if (!stopped()) await saveChannelResult(job, result, { signal, stopped })
      } catch (error) {
        if (!stopped()) {
          job.state = error?.requestMayHaveSucceeded === false ? 'failed' : 'uncertain'
          job.requestMayHaveSucceeded = job.state === 'uncertain'
          job.error = (error?.message ?? String(error)) + (job.state === 'uncertain' ? '；平台任务仍待确认，未自动重发' : '')
        }
      } finally {
        const changed = job.state !== 'uncertain' || job.error !== previousError || job.requestMayHaveSucceeded !== previousRisk
        if (changed && !options.recoverOnly && jobs.has(job.id) && job.state !== 'cancelled') await persistJobs()
        job.refreshing = null
      }
    })())
    return job.refreshing
  }

  function cancelJob(id) {
    const job = jobs.get(String(id || ''))
    if (!job) return null
    if (['done', 'failed', 'cancelled'].includes(job.state)) return publicJob(job)
    if (job.backend !== 'comfyui' && job.state === 'pending' && !job.requestStarted && !job.requestMayHaveSucceeded && !job.providerTaskId) {
      waiting.delete(job.id)
      job.controller?.abort(new Error('用户取消排队中的图片'))
      job.state = 'cancelled'
      job.requestMayHaveSucceeded = false
      job.error = '已取消；图片仍在本地排队中时没有提交到平台'
      persistJobs()
      return publicJob(job)
    }
    const mayContinue = job.requestStarted === true || job.requestMayHaveSucceeded === true || Boolean(job.providerTaskId)
      || (job.backend === 'comfyui' && job.submissionTracked !== true)
    job.controller?.abort(new Error('用户停止此图片的本地等待'))
    job.state = 'cancelled'
    job.cancelMayHaveContinued = mayContinue
    job.requestMayHaveSucceeded = job.cancelMayHaveContinued
    job.error = job.cancelMayHaveContinued
      ? (job.backend === 'comfyui' ? '本地已停止追踪；ComfyUI 中已提交的任务仍可能继续生成' : '本地已停止等待；平台请求可能已提交，仍可能继续生成并产生费用')
      : '已取消'
    persistJobs()
    return publicJob(job)
  }

  function dispose() {
    disposed = true
    waiting.clear()
    for (const job of jobs.values()) if (job.backend !== 'comfyui' && ['pending', 'running', 'uncertain'].includes(job.state)) job.controller?.abort()
  }

  return { enqueue, drainImages, cancelJob, dispose, resumeJob, resumableChannelForJob,
    get running() { return running }, get pending() { return waiting.size } }
}
