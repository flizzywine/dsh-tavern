import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Only the APK service sets this directory. The native editor atomically publishes
// the exact text shown in its preview alongside the card's selection.
export async function appendPaperTheater(assembly, cardPath, dir = process.env.DSH_PAPER_THEATER_DIR) {
  if (!dir || !cardPath) return
  const key = createHash('sha256').update(cardPath).digest('hex')
  try {
    const data = JSON.parse(await readFile(join(dir, key + '.json'), 'utf8'))
    if (data.version !== 1 || data.enabled !== true || typeof data.prompt !== 'string' || !data.prompt.trim()) return
    assembly.sections = [...(assembly.sections || []), {
      name: 'tavern:paper-theater', text: data.prompt, interpolate: false
    }]
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('纸上剧场配置读取失败，跳过本轮组件说明', error.message)
  }
}
