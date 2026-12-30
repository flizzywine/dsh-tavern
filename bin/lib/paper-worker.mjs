import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// 独立试读与调试插件不加载整个酒馆界面。构建时只取书页配色，避免把宿主选择器带入试读页。
export async function paperReadingTokens() {
  const css = await readFile(new URL('../../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const sections = css.split('/* @paper-reading-tokens */')
  if (sections.length !== 3 || !sections[1].trim()) throw new Error('tavern.css 缺少完整的纸上剧场主题区段')
  return sections[1].trim().replace(/\r\n?/g, '\n')
}

// 预览页和独立插件都没有可依赖的脚本地址。只嵌入随客户端构建的绘制代码。
export async function paperWorkerDefine(build) {
  const entry = new URL('../../tavern-plugin/src/client/paper/props/original/plates-worker.js', import.meta.url)
  const result = await build({
    entryPoints: [fileURLToPath(entry)], bundle: true, write: false,
    platform: 'browser', format: 'iife', minify: true, target: 'es2022'
  })
  return { __DSH_PAPER_WORKER__: JSON.stringify(result.outputFiles[0].text) }
}
