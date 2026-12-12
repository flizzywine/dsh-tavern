import { join } from 'node:path'
import { prepareWorldbookRestore } from '../worldbook-service.js'
import { normalizeDefinitions } from '../definition-schema.js'
import { errText } from '../diagnostics.js'

export function createBackupRoutes({ files, worldbooks, definitionStore, consoleState }) {
  const { root: ROOT, config: CONFIG_PATH, definitions: DEFS_PATH, readJson, writeJsonSafe } = files
  return {
    async 'export-all'({ ok }) {
      const [defs, books, cfg, jobsStore, plansStore, pkg] = await Promise.all([
        readJson(DEFS_PATH, null), worldbooks.backup(), readJson(CONFIG_PATH, null),
        readJson(join(ROOT, 'jobs-store.json'), null), readJson(join(ROOT, 'plans-store.json'), null), readJson(join(ROOT, 'package.json'), {}).catch(() => ({})),
      ])
      return ok({ bundle: {
        kind: 'dsh-tavern-image/backup', version: 1, pluginVersion: String(pkg?.version ?? ''), exportedAt: new Date().toISOString(),
        counts: {
          characters: Array.isArray(defs?.characters) ? defs.characters.length : 0,
          outfits: Array.isArray(defs?.outfits) ? defs.outfits.length : 0,
          worldbook: books.worldbook.entries.length, worldbookOutfits: books.worldbookOutfits.entries.length,
          jobs: Array.isArray(jobsStore?.jobs) ? jobsStore.jobs.length : Object.keys(jobsStore ?? {}).length,
        },
        data: { definitions: defs, ...books, config: cfg, jobsStore, plansStore },
      } })
    },

    async 'import-all'({ body, ok, fail }) {
      const bundle = body?.bundle && typeof body.bundle === 'object' ? body.bundle : body
      const data = bundle?.data && typeof bundle.data === 'object' ? bundle.data : null
      if (!data) return fail(400, '包里没有 data 字段，不像是本插件导出的备份')
      if (bundle?.kind && bundle.kind !== 'dsh-tavern-image/backup') return fail(400, '备份类型不对：' + String(bundle.kind))
      const cur = await readJson(DEFS_PATH, null)
      const nextDefinitions = data.definitions && typeof data.definitions === 'object' ? normalizeDefinitions(data.definitions) : null
      const nextChars = nextDefinitions?.characters.length ?? null, curChars = Array.isArray(cur?.characters) ? cur.characters.length : 0
      if (curChars > 0 && nextChars === 0) return fail(400, '包里的角色是 0 个，而你现在有 ' + curChars + ' 个。为防止清空，已拒绝导入。', { refused: 'would-empty-characters' })
      const backupDir = join(ROOT, 'backups'), written = [], skipped = []
      let books
      try { books = prepareWorldbookRestore(data) }
      catch (error) { return fail(400, '世界书备份无效：' + error.message) }
      try {
        if (nextDefinitions) { await definitionStore.update(() => nextDefinitions); written.push('角色库') } else skipped.push('角色库')
        const restored = await worldbooks.restore(books)
        written.push(...restored.written)
        skipped.push(...restored.skipped)
        for (const [val, file, label] of [[data.config && typeof data.config === 'object' ? data.config : null, CONFIG_PATH, '渠道配置'], [data.jobsStore, join(ROOT, 'jobs-store.json'), '出图记录'], [data.plansStore, join(ROOT, 'plans-store.json'), '规划记录']]) {
          if (val) { await writeJsonSafe(file, val, backupDir); written.push(label) } else skipped.push(label)
        }
      } catch (error) { return fail(500, '写入失败：' + errText(error)) }
      return ok({ written, skipped, counts: { characters: nextChars ?? 0, worldbook: Array.isArray(data.worldbook?.entries) ? data.worldbook.entries.length : 0 }, note: '图片本体不在包里，历史图要显示需要另外复制 cache/ 目录。', state: await consoleState().catch(() => null) })
    },
  }
}
