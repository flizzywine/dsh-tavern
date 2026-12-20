import { limitConcurrency } from './concurrency.js'
import { stat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readImageFileMetadata } from './image-file-metadata.js'

function matchesHeader(header, info) {
  return info?.isFile() && info.size === header.byteLength && info.mtimeMs === header.mtimeMs && info.ctimeMs === header.ctimeMs
    && ['', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(header.mediaType)
    && (header.width === null || Number.isSafeInteger(header.width))
    && (header.height === null || Number.isSafeInteger(header.height))
}

export async function restoreJobs({
  jobs, registerJob, jobsFile, cacheDir, cardGalleryDir, cardImageDir, readJson, writeJsonAtomic, logger,
}) {
  const extensions = ['.img', '.png', '.jpg', '.jpeg', '.webp', '.gif']
  const imageFile = /^((?:card-)?[0-9a-f-]{36})\.(?:img|png|jpe?g|webp|gif)$/i
  const filenameKey = name => process.platform === 'win32' ? name.toLowerCase() : name
  const io = limitConcurrency(8)
  const fileInfo = async file => file ? stat(file).catch(error => {
    // Keep unreadable paths linked so gallery deletion can still report an I/O error.
    return ['ENOENT', 'ENOTDIR'].includes(error.code) ? null : { isFile: () => false }
  }) : null
  const hasImageData = info => info?.isFile() && info.size > 0
  const indexFile = join(cacheDir, '.gallery-index.json')
  const [saved, gallery, index, directories] = await Promise.all([
    readJson(jobsFile, null).catch(() => null),
    readJson(join(cardGalleryDir, 'jobs.json'), []).catch(() => []),
    readJson(indexFile, null).catch(() => null),
    Promise.all([cacheDir, cardImageDir].map(async dir => {
      const names = await readdir(dir).catch(() => [])
      return [dir, new Map(names.map(name => [filenameKey(name), name]))]
    })),
  ])
  const restored = await Promise.all(Object.values(saved ?? {}).filter(item => typeof item?.id === 'string' && item.id).map(item => io(async () => {
    const job = { ...item, params: item.params ?? {} }
    const reference = job.referenceSnapshot
    if (reference?.definitionsFrom) {
      const { definitionsFrom, ...snapshot } = reference
      job.referenceSnapshot = { ...snapshot, definitions: saved[definitionsFrom]?.referenceSnapshot?.definitions }
    }
    // An old cache placeholder must not consume the persisted history quota.
    if (job.label === '历史图片' && !job.key && !job.positive && !job.favorite && !job.trashedAt) job.fromCache = true
    let info = await fileInfo(job.file)
    if (!hasImageData(info)) {
      if (!info) job.file = undefined
      job.byteLength = 0
      search: for (const [dir, files] of directories) {
        for (const ext of extensions) {
          const name = files.get(filenameKey(String(job.id) + ext))
          if (!name) continue
          const candidate = join(dir, name)
          const candidateInfo = await fileInfo(candidate)
          if (hasImageData(candidateInfo)) {
            info = candidateInfo
            job.file = candidate
            break search
          }
        }
      }
    }
    if (job.fromCache && job.parentJobId && !hasImageData(info)) return null
    if (hasImageData(info)) {
      job.byteLength = info.size
      if (job.fromCache && info.mtimeMs) job.createdAt = info.mtimeMs
      // A complete local file takes precedence over a stale pending record.
      if (job.state !== 'done') Object.assign(job, { state: 'done', percent: 100, error: undefined })
    }
    if (!job.mediaType) {
      const metadata = hasImageData(info) ? await readImageFileMetadata(job.file).catch(() => null) : null
      job.mediaType = metadata?.mediaType || 'image/png'
    }
    const local = !job.backend || job.backend === 'comfyui'
    const notSubmitted = job.submissionTracked === true && job.requestStarted === false && job.requestMayHaveSucceeded !== true
    if (['pending', 'running'].includes(job.state) && (!local || !job.comfyId || notSubmitted)) {
      job.requestMayHaveSucceeded = job.requestMayHaveSucceeded === true || job.requestStarted === true
        || (job.state === 'running' && job.submissionTracked !== true)
      job.state = job.requestMayHaveSucceeded ? 'uncertain' : 'failed'
      job.error = job.requestMayHaveSucceeded ? '插件重启后无法确认平台是否已接单；请先在平台检查任务，未自动重试' : '插件重启中断了尚未提交的排队任务，可以手动重试'
    }
    return job
  })))
  for (const job of restored) if (job) registerJob(job)

  // Recover unindexed images, preserving cache then card-gallery precedence.
  const cardIds = new Set(Array.isArray(gallery) ? gallery.map(item => item?.id).filter(id => typeof id === 'string') : [])
  const candidates = []
  for (const [dir, files] of directories) {
    for (const name of files.values()) {
      const id = imageFile.exec(name)?.[1]
      if (id && !jobs.has(id)) candidates.push({ dir, name, id })
    }
  }
  let added = 0
  // This derived index contains only image header data. Directory listings and
  // file stats stay authoritative, including after an external delete or replace.
  const previous = index?.version === 1 ? index.files : null
  const next = Object.create(null)
  let changed = false
  const metadata = await Promise.all(candidates.map(({ dir, name }) => io(async () => {
    const key = (dir === cardImageDir ? 'card/' : 'cache/') + name
    const path = join(dir, name)
    const header = previous?.[key]
    if (header && matchesHeader(header, await fileInfo(path))) {
      next[key] = header
      return header
    }
    const info = await readImageFileMetadata(path).catch(() => null)
    if (info?.byteLength) {
      next[key] = info
      changed = true
    }
    return info
  })))
  if (changed || (previous && Object.keys(previous).length !== Object.keys(next).length)) {
    // The gallery still opens on read-only media. Never persist a derived
    // record in the durable submission history.
    await writeJsonAtomic(indexFile, { version: 1, files: next }, { compact: true }).catch(() => {})
  }
  for (const [index, { dir, name, id }] of candidates.entries()) {
    const info = metadata[index]
    if (!info?.byteLength || jobs.has(id)) continue
    const { byteLength, width, height, mtimeMs, mediaType } = info
    const size = width !== null && height !== null ? { width, height } : null
    const source = dir === cardImageDir || id.startsWith('card-') || cardIds.has(id) ? 'card' : 'play'
    registerJob({ id, source, state: 'done', percent: 100, createdAt: mtimeMs || Date.now(), fromCache: true,
      file: join(dir, name), size, params: {}, label: '历史图片', byteLength,
      mediaType: mediaType || (/\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : /\.gif$/i.test(name) ? 'image/gif' : 'image/png') })
    added++
  }
  if (added) logger.info?.('dsh-tavern-image: 从 cache 补回 ' + added + ' 张历史图片')
  if (jobs.size) logger.info?.('dsh-tavern-image: 作业记录共 ' + jobs.size + ' 条')
}
