import { randomUUID } from 'node:crypto'
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

export function createReferenceRoutes({
  config, getDefinitions, referenceStore, referenceWrites, putReferenceImage, referenceFromJob, storeLentPicture,
  jobs, jobsFile, readJson, readBody,
}) {
  let referenceGcPreview
  return {
    'reference-image'({ request, response, url, needPanelJson, ok, fail, runJson }) {
      return runJson(async () => {
        if (request.method === 'GET') {
          const id = String(url?.searchParams?.get('id') ?? '')
          await storeLentPicture({ id })
          const image = await referenceStore.readById(id)
          response.writeHead(200, { 'content-type': image.mediaType, 'content-length': image.data.length, 'cache-control': 'private, max-age=1800', 'x-content-type-options': 'nosniff' })
          response.end(image.data)
        } else if (request.method === 'POST') {
          if (!needPanelJson('请从配图设置上传参考图')) return
          const input = await readBody(request, 44 * 1024 * 1024)
          const referenceImage = input.jobId ? await referenceFromJob(input.jobId, input.name)
            : await putReferenceImage({ data: input.data, mediaType: input.mediaType, name: input.name })
          ok({ referenceImage })
        } else fail(405, 'method-not-allowed')
      })
    },

    'reference-gc'({ request, needPanelJson, ok, fail, runJson }) {
      if (!['GET', 'POST'].includes(request.method)) return fail(405, 'method-not-allowed')
      return runJson(async () => {
        let token
        if (request.method === 'POST') {
          if (!needPanelJson('请从生图设置里清理参考图')) return
          token = (await readBody(request, 1024))?.token
        }
        await referenceWrites(async () => {
          const preview = referenceGcPreview
          if (request.method === 'POST') {
            if (!preview || token !== preview.token || Date.now() >= preview.expiresAt) return fail(409, '清理预览已失效，请重新统计')
            referenceGcPreview = undefined
          }
          const directory = await referenceStore.prepareDirectory()
          const cutoff = Date.now() - 24 * 60 * 60 * 1000
          const files = new Map()
          for (const id of await readdir(directory)) {
            if (!/^[0-9a-f]{64}$/.test(id)) continue
            const info = await lstat(join(directory, id)).catch(error => { if (error.code !== 'ENOENT') throw error })
            if (info?.isFile() && info.nlink === 1) files.set(id, info)
          }
          const referenced = new Set()
          const collect = value => { for (const id of JSON.stringify(value).match(/\b[0-9a-f]{64}\b/g) || []) referenced.add(id) }
          collect(await readJson(jobsFile, null)); collect(config); collect(getDefinitions())
          for (const job of jobs.values()) collect(job.referenceSnapshot ?? null)
          const unreferenced = [...files].filter(([id]) => !referenced.has(id))
          const orphans = unreferenced.filter(([, info]) => info.mtimeMs < cutoff)
          if (request.method === 'GET') {
            const nextToken = randomUUID()
            referenceGcPreview = { token: nextToken, files: new Map(orphans), expiresAt: Date.now() + 10 * 60 * 1000 }
            return ok({ token: nextToken, total: files.size, totalBytes: [...files.values()].reduce((s, info) => s + info.size, 0),
              referenced: files.size - unreferenced.length, protectedCount: unreferenced.length - orphans.length,
              orphanCount: orphans.length, orphanBytes: orphans.reduce((s, [, info]) => s + info.size, 0) })
          }
          const candidates = orphans.filter(([id, info]) => {
            const b = preview.files.get(id)
            return b && info.dev === b.dev && info.ino === b.ino && info.mtimeMs === b.mtimeMs && info.ctimeMs === b.ctimeMs
          })
          const results = await Promise.allSettled(candidates.map(([id]) => rm(join(directory, id))))
          let removed = 0, removedBytes = 0
          results.forEach((result, i) => { if (result.status === 'fulfilled') { removed += 1; removedBytes += candidates[i][1].size } })
          ok({ removed, removedBytes, kept: files.size - removed, failed: results.length - removed })
        })
      })
    },
  }
}
