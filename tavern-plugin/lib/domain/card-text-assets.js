import { safeResourceName } from './file-resources.js'
import { cardSource, name as stylePlugin } from '../../packages/dsh-tavern-style-recall/lib/index.js'

const ASSETS = {
  script: { path: 'assets/x_dsh_text/script.txt', label: '剧本' },
  styleReference: { path: 'assets/x_dsh_text/style-reference.txt', label: '文风参考' }
}
const MAX_TEXT_ASSET_BYTES = 64 * 1024 ** 2

function archiveError(message) {
  return Object.assign(new Error(message), { code: 'TAVERN_CARD_ARCHIVE_INVALID' })
}

// These assets are playable UTF-8 text from the script library, independent of the source file's container.
export async function readCardTextAssets(zip, value, { readText }) {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw archiveError('dsh.json 的 textAssets 应为对象')
  const result = {}
  for (const [key, asset] of Object.entries(ASSETS)) {
    if (!Object.hasOwn(value, key)) continue
    const ref = value[key]
    if (ref === null || (key === 'styleReference' && ref === false)) { result[key] = ref; continue }
    let title
    try { title = typeof ref?.title === 'string' && safeResourceName(ref.title) } catch {}
    if (!title || title !== ref.title || ref.path !== asset.path) throw archiveError('卡包' + asset.label + '的文本素材声明无效')
    const entry = zip.entries.get(asset.path)
    if (!entry || entry.size < 1 || entry.size > MAX_TEXT_ASSET_BYTES) throw archiveError('卡包' + asset.label + '缺失、为空或超过 64 MiB')
    if (!readText) { result[key] = { title }; continue }
    const bytes = await zip.readBuffer(entry, MAX_TEXT_ASSET_BYTES)
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw archiveError('卡包' + asset.label + '必须使用 UTF-8 文本') }
    if (!text.trim()) throw archiveError('卡包' + asset.label + '没有可用的文本')
    // EPUB and JSONL were already converted to playable text before export.
    result[key] = { title, name: title.replace(/\.(epub|jsonl)$/i, '.txt'), text }
  }
  return result
}

export function createCardTextAssets({ fileResources, pluginData }) {
  async function collect(cardPath, { roles = Object.keys(ASSETS), backup = false } = {}) {
    const manifest = {}, entries = []
    for (const key of roles) {
      const source = key === 'script' ? await fileResources.scriptForCard(cardPath)
        : cardSource(await pluginData?.read(stylePlugin), cardPath)
      if (source === null && key === 'styleReference') { manifest[key] = false; continue }
      if (!source) { if (backup) manifest[key] = null; continue }
      const { path, label } = ASSETS[key]
      const text = await fileResources.readText(source)
      if (!text?.trim()) throw new Error('找不到人物卡绑定的' + label + '文本：' + source)
      const data = Buffer.from(text)
      if (data.length > MAX_TEXT_ASSET_BYTES) throw new Error('人物卡绑定的' + label + '超过 64 MiB：' + source)
      manifest[key] = { path, title: source.split('/').pop() }
      entries.push({ path, data })
    }
    return Object.keys(manifest).length ? { manifest, entries } : undefined
  }

  async function install(cardPath, assets) {
    const { script, styleReference } = assets || {}
    // Check this before attaching any script, even if the style plugin is not running.
    if (styleReference !== undefined && !pluginData) throw new Error('当前酒馆无法保存人物卡文风参考绑定')
    if (script === null) await fileResources.unbindMaterial(cardPath)
    else if (script) await fileResources.importBoundScript(cardPath, script)
    if (styleReference === undefined) return
    const source = styleReference === false ? null : styleReference === null ? ''
      : await fileResources.importText('source', styleReference, undefined, { unique: true, reuse: true })
    await pluginData.update(stylePlugin, data => {
      const cardSources = { ...data?.cardSources }
      if (source === '') delete cardSources[cardPath]
      else cardSources[cardPath] = source
      return { ...data, cardSources }
    })
  }

  return { collect, install }
}
