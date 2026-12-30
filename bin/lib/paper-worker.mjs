import { fileURLToPath } from 'node:url'

// 预览页和独立插件都没有可依赖的脚本地址。只嵌入随客户端构建的绘制代码。
export async function paperWorkerDefine(build) {
  const entry = new URL('../../tavern-plugin/src/client/paper/props/original/plates-worker.js', import.meta.url)
  const result = await build({
    entryPoints: [fileURLToPath(entry)], bundle: true, write: false,
    platform: 'browser', format: 'iife', minify: true, target: 'es2022'
  })
  return { __DSH_PAPER_WORKER__: JSON.stringify(result.outputFiles[0].text) }
}
