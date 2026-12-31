import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'

const PRINT_FILE_RE = /^[a-z]+-[a-zA-Z0-9]+-[a-f0-9]{16}\.webp$/
const SHA256_RE = /^[a-f0-9]{64}$/

// 独立试读与调试插件不加载整个酒馆界面。构建时只取书页配色，避免把宿主选择器带入试读页。
export async function paperReadingTokens() {
  const css = await readFile(new URL('../../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const sections = css.split('/* @paper-reading-tokens */')
  if (sections.length !== 3 || !sections[1].trim()) throw new Error('tavern.css 缺少完整的纸上剧场主题区段')
  return sections[1].trim().replace(/\r\n?/g, '\n')
}

async function loadPrintsManifest() {
  const dir = new URL('../../tavern-plugin/lib/paper-theater/prints/', import.meta.url)
  const manifestPath = new URL('manifest.json', dir)
  let raw
  try {
    raw = await readFile(manifestPath, 'utf8')
  } catch {
    return null
  }
  const manifest = JSON.parse(raw)
  const checked = new Set()
  for (const entry of Object.values(manifest.entries || {})) {
    for (const layer of Object.values(entry.layers || {})) {
      if (!layer?.file || checked.has(layer.file)) continue
      if (!PRINT_FILE_RE.test(layer.file)) {
        throw new Error(`纸上剧场预制图文件名非法：${layer.file}`)
      }
      if (!Number.isInteger(layer.bytes) || layer.bytes <= 0) {
        throw new Error(`纸上剧场预制图缺少有效字节数：${layer.file}`)
      }
      if (typeof layer.sha256 !== 'string' || !SHA256_RE.test(layer.sha256)) {
        throw new Error(`纸上剧场预制图缺少有效 SHA-256：${layer.file}`)
      }
      // 预制 WebP 已托管在 media-assets 分支按需下载；若本地开发目录存在则顺带核验完整性。
      const fileUrl = new URL(layer.file, dir)
      const info = await stat(fileUrl).catch(() => null)
      if (info) {
        if (info.size !== layer.bytes) throw new Error(`纸上剧场预制图字节数不匹配：${layer.file}`)
        const sha = createHash('sha256').update(await readFile(fileUrl)).digest('hex')
        if (sha !== layer.sha256) throw new Error(`纸上剧场预制图 SHA-256 不匹配：${layer.file}`)
      }
      checked.add(layer.file)
    }
  }
  return manifest
}

// 纯预制图架构：不再向客户端打包内联 Worker 制版代码，仅校验并注入预制无字图清单与路径前缀。
export async function paperWorkerDefine(_build, printPrefix = '/api/dsh-tavern/paper-media?print=') {
  const prints = await loadPrintsManifest()
  return {
    __DSH_PAPER_PRINTS__: JSON.stringify(prints),
    __DSH_ART_PREFIX__: JSON.stringify(printPrefix.endsWith('/prints/')
      ? printPrefix.slice(0, -'prints/'.length)
      : '/api/dsh-tavern/client-assets/paper/'),
    __DSH_PRINT_PREFIX__: JSON.stringify(printPrefix)
  }
}
