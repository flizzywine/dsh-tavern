import { errText } from '../diagnostics.js'

export function createGalleryRoutes({
  jobs, jobSource, recentJobs, consoleJob, galleryWrites, persistJobs, deleteJob, removeJobFile, forgetJobs,
}) {
  return {
    history({ url, ok, fail }) {
      const source = url?.searchParams?.get('source') || ''
      if (source && !['play', 'card'].includes(source)) return fail(400, 'source 必须是 play 或 card')
      const gallery = url?.searchParams?.get('gallery') || ''
      const visible = job => gallery === 'trash' ? Boolean(job.trashedAt) : !job.trashedAt && (gallery !== 'favorite' || job.favorite === true)
      const matches = job => visible(job) && (!source || jobSource(job) === source)
      const view = url?.searchParams?.get('view')
      if (view === 'versions') {
        const selected = jobs.get(url.searchParams.get('id'))
        if (!selected || !matches(selected)) return fail(404, '找不到这张插图')
        const root = selected.versionRoot || selected.id
        const sameGallery = job => matches(job) && jobSource(job) === jobSource(selected)
        const ready = job => job.state === 'done' && job.byteLength && sameGallery(job)
        const versions = []
        for (const job of jobs.values()) {
          if ((job.versionRoot || job.id) !== root || (job !== selected && !ready(job))) continue
          versions.push({ id: job.id, parentJobId: job.parentJobId, createdAt: job.createdAt })
        }
        versions.sort((a, b) => a.createdAt - b.createdAt)
        return ok({ versions, ids: url.searchParams.has('recent') ? recentJobs(ready).map(job => job.id).reverse() : undefined })
      }
      if (view === 'recent') return ok({ jobs: recentJobs(job => matches(job) && job.state === 'done' && job.byteLength)
        .map(({ id, label, turn, createdAt }) => ({ id, label, turn, createdAt })) })
      if (view !== 'gallery') return ok({ jobs: recentJobs(matches).map(consoleJob) })
      const results = []
      for (const job of jobs.values()) {
        if (job.state !== 'done' || !job.byteLength || !matches(job)) continue
        results.push({
          id: job.id, source: source || jobSource(job), hasImage: true, label: job.label ?? '', gameId: job.gameId ?? '',
          size: job.size ? job.size.width + 'x' + job.size.height : '', createdAt: job.createdAt, completedAt: job.completedAt ?? null,
          favorite: job.favorite === true, trashedAt: job.trashedAt || null,
        })
      }
      return ok({ jobs: results })
    },

    async 'gallery-item'({ body, ok, fail }) {
      const job = jobs.get(String(body?.id ?? ''))
      if (!job || job.state !== 'done' || !job.file || jobSource(job) !== 'play') return fail(404, '找不到这张游玩画廊图片')
      if (!['favorite', 'unfavorite', 'trash', 'restore'].includes(body.operation)) return fail(400, '画廊操作无效')
      if (galleryWrites.has(job.id)) return fail(409, '图片正在更新')
      if (!job.favorite && !job.trashedAt && ['favorite', 'trash'].includes(body.operation)) {
        let protectedCount = 0
        for (const item of jobs.values()) {
          if (item.favorite || item.trashedAt) protectedCount++
          if (protectedCount >= 150) return fail(409, '收藏和回收站已满，请先恢复图片或取消收藏')
        }
      }
      galleryWrites.add(job.id)
      const previous = { favorite: job.favorite, trashedAt: job.trashedAt, fromCache: job.fromCache }
      if (body.operation === 'favorite' || body.operation === 'unfavorite') job.favorite = body.operation === 'favorite'
      else job.trashedAt = body.operation === 'trash' ? Date.now() : null
      job.fromCache = false
      try { await persistJobs({ required: true }); ok({ job: consoleJob(job) }) }
      catch (error) { Object.assign(job, previous); fail(500, error) }
      finally { galleryWrites.delete(job.id) }
      return
    },

    async 'gallery-delete'({ body, ok, fail }) {
      const direct = body.direct === true
      if (direct && body.all === true) return fail(400, '请指定要删除的图片')
      const ids = !direct && body.all === true
        ? [...jobs.values()].filter(job => jobSource(job) === 'play' && job.trashedAt && job.state === 'done' && job.file).map(job => job.id)
        : Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : null
      if (!ids || !ids.length && body.all !== true) return fail(400, '请选择要删除的图片')
      if (ids.some(id => { const j = jobs.get(id); return !j || jobSource(j) !== 'play' || Boolean(j.trashedAt) === direct || j.state !== 'done' || !j.file })) {
        return fail(409, direct ? '图片已变更或不可删除，请刷新后重试' : '只能彻底删除回收站里的图片，请刷新后重试')
      }
      if (ids.some(id => galleryWrites.has(id))) return fail(409, '图片正在更新，请稍后重试')
      for (const id of ids) galleryWrites.add(id)
      const removed = [], failed = []
      try {
        for (const id of ids) {
          const job = jobs.get(id)
          if (!job) continue
          try {
            await removeJobFile(job)
            removed.push(job)
          } catch (error) { failed.push({ id, error: errText(error) }) }
        }
        try { await forgetJobs(removed) }
        catch (error) {
          for (const job of removed) failed.push({ id: job.id, error: errText(error) })
          return ok({ deleted: [], failed })
        }
        ok({ deleted: removed.map(job => job.id), failed })
      } finally { for (const id of ids) galleryWrites.delete(id) }
      return
    },

    'delete-job': ({ body, ok, fail, runJson }) => runJson(async () => {
      const id = String(body?.jobId ?? '')
      if (!id) return fail(400, '缺少 jobId')
      if (galleryWrites.has(id)) return fail(409, '图片正在更新，请稍后重试')
      const existed = await deleteJob(id)
      ok({ removed: existed, existed: Boolean(existed) })
    }),
  }
}
