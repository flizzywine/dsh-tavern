import { createHash } from 'node:crypto'

// Retain unresolved provider requests even when the ordinary history limit is reached.
const preserveJob = job => ['pending', 'running', 'uncertain'].includes(job.state)
  || job.favorite || job.trashedAt || job.requestMayHaveSucceeded === true || job.cancelMayHaveContinued === true
  || (job.state === 'cancelled' && job.requestStarted === true)

export function jobSource(job) {
  if (job.source === 'card' || job.source === 'play') return job.source
  return String(job.id || '').startsWith('card-') || job.label === '卡片工作台' && String(job.key || '').startsWith('card-') ? 'card' : 'play'
}

function jobRecord(job) {
  return {
    id: job.id, state: job.state, percent: job.backend === 'comfyui' && job.state !== 'done' ? 0 : (job.percent ?? 0), createdAt: job.createdAt, completedAt: job.completedAt,
    workflowId: job.workflowId, outputNode: job.outputNode, providerModel: job.providerModel,
    parentJobId: job.parentJobId, versionRoot: job.versionRoot, editContext: job.editContext,
    file: job.file, favorite: job.favorite === true, trashedAt: job.trashedAt || null, size: job.size ?? null, params: job.params ?? {}, label: job.label ?? '', source: jobSource(job),
    positive: job.positive ?? '', negative: job.negative ?? '',
    byteLength: job.byteLength ?? 0, mediaType: job.mediaType ?? '', seed: job.seed ?? null, resultSeed: job.resultSeed, usage: job.usage, promptSystem: job.promptSystem, promptTemplate: job.promptTemplate,
    error: job.error ?? undefined,
    // 落盘 key，重启后才能重建 byKey（见 restoreJobs）
    key: job.key ?? '',
    // 落盘 ComfyUI 作业号：重启后后台轮询才能接着把这批图取回来。
    // 不存的话，重启后这条作业永远停在 pending，图留在 ComfyUI 里没人认领。
    comfyId: job.comfyId ?? null,
    backend: job.backend ?? 'comfyui', channelId: job.channelId ?? '', channelName: job.channelName ?? '',
    requestStarted: job.requestStarted === true,
    requestMayHaveSucceeded: job.requestMayHaveSucceeded === true,
    providerTaskId: job.providerTaskId ?? '', cancelMayHaveContinued: job.cancelMayHaveContinued === true,
    channelEndpoint: job.channelEndpoint ?? '', comfyEndpoint: job.comfyEndpoint ?? '',
    providerTaskProvider: job.providerTaskProvider ?? '',
    characterSnapshot: job.characterSnapshot ?? null, comfySimple: job.comfySimple ?? null,
    comfyRecipe: job.comfyRecipe ?? null,
    generationMode: job.generationMode ?? 'text', requestedGenerationMode: job.requestedGenerationMode ?? job.generationMode ?? 'text', generationModeReason: job.generationModeReason ?? '', promptMode: job.promptMode,
    referenceSnapshot: job.referenceSnapshot ?? null, submittedPrompt: job.submittedPrompt ?? '', submittedNegative: job.submittedNegative,
    submittedCharacters: job.submittedCharacters, promptAssembly: job.promptAssembly ?? null,
    cardPositive: job.cardPositive, cardNegative: job.cardNegative, cardCharacterPrompts: job.cardCharacterPrompts, cardPreset: job.cardPreset, cardSeedSupported: job.cardSeedSupported,
    submissionTracked: job.submissionTracked === true,
    gameId: job.gameId ?? '', turn: job.turn ?? null, textVersion: job.textVersion ?? '',
    imageOutputWarning: job.imageOutputWarning ?? '',
    loras: job.loras ?? [],
  }
}

// Each job owns a frozen copy. Rebuild the links within each atomic write so
// deleting or expiring the first copy never leaves another job pointing at it.
const definitionKeys = new WeakMap()
function shareDefinitions(record, owners) {
  const reference = record.referenceSnapshot
  const definitions = reference?.definitions
  if (!definitions || typeof definitions !== 'object') return
  let key = definitionKeys.get(definitions)
  if (key === undefined) {
    const json = JSON.stringify(definitions)
    key = json.length > 4096 ? createHash('sha256').update(json).digest('hex') : ''
    definitionKeys.set(definitions, key)
  }
  if (!key) return
  const owner = owners.get(key)
  if (owner) record.referenceSnapshot = { ...reference, definitions: undefined, definitionsFrom: owner }
  else owners.set(key, record.id)
}

function snapshot(jobs, diag) {
  // Placeholders reconstructed from image files never count towards history.
  const retained = [], recent = []
  for (const job of jobs.values()) {
    if (job.fromCache) continue
    if (['done', 'failed', 'cancelled'].includes(job.state)) diag.finishJob(job.id)
    if (preserveJob(job)) retained.push(job)
    else recent.push(job)
  }
  const oldestFirst = (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
  const records = Object.create(null)
  const owners = new Map()
  for (const job of [...retained.sort(oldestFirst), ...recent.sort(oldestFirst).slice(-150)]) {
    const record = jobRecord(job)
    shareDefinitions(record, owners)
    records[job.id] = record
  }
  for (const job of jobs.values()) {
    if (!job.parentJobId || records[job.id] || !job.file || job.state !== 'done') continue
    const { id, parentJobId, versionRoot, createdAt, gameId, turn, file, mediaType, size, key } = job
    records[id] = { id, parentJobId, versionRoot, createdAt, gameId, turn, file, mediaType, size,
      key: key?.startsWith('image-edit:') ? key : undefined, source: jobSource(job), fromCache: true, state: 'done', percent: 100 }
  }
  return records
}

export function createJobStore({ jobs, byKey, write, diag, logger }) {
  const monitored = new Set()
  let newestFirst = null
  function registerJob(job) {
    jobs.set(job.id, job)
    if (job.key) byKey.set(String(job.key), job.id)
    if (['pending', 'running', 'uncertain'].includes(job.state)) monitored.add(job)
    newestFirst = null
  }
  function removeJob(id) {
    const job = jobs.get(id)
    if (!job) return false
    jobs.delete(id)
    monitored.delete(job)
    newestFirst = null
    return true
  }
  function recentJobs(visible, limit = 60) {
    // Creation time is fixed after insertion. State and gallery flags stay live.
    newestFirst ??= [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt)
    if (!visible) return newestFirst.slice(0, limit)
    const result = []
    for (const job of newestFirst) {
      if (visible(job)) result.push(job)
      if (result.length === limit) break
    }
    return result
  }

  function sweep() {
    if (jobs.size <= 200) return
    // 两种来源各保留 200 条，避免任一来源的历史挤掉另一边仍要查看的结果。
    const histories = { play: [], card: [] }
    for (const job of jobs.values()) {
      if (job.state !== 'done' || !job.byteLength) histories[jobSource(job)].push(job)
    }
    for (const source of ['play', 'card']) {
      const history = histories[source]
      if (history.length <= 200) continue
      const ordered = history.filter(job => !preserveJob(job))
        .sort((a, b) => a.createdAt - b.createdAt)
      for (const job of ordered.slice(0, history.length - 200)) {
        removeJob(job.id)
        if (job.key && byKey.get(job.key) === job.id) byKey.delete(job.key)
      }
    }
  }

  // Only requests waiting for the same type of write share a snapshot.
  // Once capture starts, subsequent callers always wait for a new write.
  let pending = null
  let jobsWritePromise = Promise.resolve()
  function persistJobs({ required = false } = {}) {
    if (pending?.required === required) return pending.promise
    const batch = { required }
    batch.promise = jobsWritePromise.catch(() => {}).then(async () => {
      if (pending === batch) pending = null
      try {
        await write(snapshot(jobs, diag), { compact: true, flush: required })
      } catch (error) {
        if (required) throw Object.assign(new Error('保存生图任务失败，请检查本地存储空间和权限', { cause: error }), { submissionNotStarted: true })
        logger.warn?.('dsh-tavern-image: 保存生图任务失败：' + String(error?.message ?? error))
      }
    })
    pending = batch
    jobsWritePromise = batch.promise
    return batch.promise
  }

  // Background job work (image requests, provider and ComfyUI result checks) ends with a persistJobs() nobody
  // awaits. Unloading waits for that work and then for the write queue, so no write outlives the plugin.
  const backgroundJobWork = new Set()
  function trackJobWork(promise) {
    backgroundJobWork.add(promise)
    promise.finally(() => backgroundJobWork.delete(promise)).catch(() => {})
    return promise
  }
  async function settleJobWrites() {
    for (let written; backgroundJobWork.size || written !== jobsWritePromise;) {
      await Promise.allSettled(backgroundJobWork)
      written = jobsWritePromise
      await written.catch(() => {})
    }
  }

  return { registerJob, removeJob, monitored, recentJobs, sweep, persistJobs, trackJobWork, settleJobWrites }
}
