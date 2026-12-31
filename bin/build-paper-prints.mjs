#!/usr/bin/env node
// 生成纸上剧场全部 14 个内置道具的降档无字预制 WebP 素材（按需手动运行，日常构建仅校验清单）。
// 用法：
//   node bin/build-paper-prints.mjs [--out <目录>] [--manifest-only]
// 默认输出：WebP 写入 <out>（默认 tavern-plugin/lib/paper-theater/prints，供发布至 media-assets 分支），
// 清单（含完整 64 位 sha256 与文件字节数）同步写入 tavern-plugin/lib/paper-theater/prints/manifest.json。
import { createHash } from 'node:crypto'
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DEFAULT_OUT_DIR = path.join(ROOT, 'tavern-plugin/lib/paper-theater/prints')
const outArgIdx = process.argv.indexOf('--out')
const OUT_DIR = outArgIdx >= 0 && process.argv[outArgIdx + 1]
  ? path.resolve(process.argv[outArgIdx + 1])
  : DEFAULT_OUT_DIR
const MANIFEST_PATH = path.join(ROOT, 'tavern-plugin/lib/paper-theater/prints/manifest.json')
const OUT_MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json')
const WORKER_ENTRY = path.join(ROOT, 'tavern-plugin/src/client/paper/props/original/plates-worker.js')

const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = bytes => sha256Hex(bytes).slice(0, 16)

// 全 14 个内置道具的无字预制清单：按降档分档（1.0x~1.5x）与有损 WebP 压体积，所有动态文字均在客户端叠画。
const JOBS = [
  // 1. 火漆信
  {
    id: 'letter:closed',
    template: 'letter',
    part: 'closed',
    scale: 1.25,
    quality: 0.78,
    input: { block: { item: { template: 'letter' }, fields: ['', '', ''] }, skin: {}, part: 'closed', scale: 1.25 }
  },
  {
    id: 'letter:open',
    template: 'letter',
    part: 'open',
    scale: 1.25,
    quality: 0.78,
    input: { block: { item: { template: 'letter' }, fields: ['', '', ''] }, skin: {}, part: 'open', scale: 1.25 }
  },
  {
    id: 'letter:full',
    template: 'letter',
    part: 'full',
    scale: 1.25,
    quality: 0.78,
    input: { block: { item: { template: 'letter' }, fields: ['', '', ''] }, skin: {}, part: 'full', scale: 1.25 }
  },
  // 2. 轮渡船票
  {
    id: 'ticket:full',
    template: 'ticket',
    part: 'full',
    scale: 1.125,
    quality: 0.78,
    input: { block: { item: { template: 'ticket' }, fields: ['', '', '', ''] }, skin: {}, part: 'full', scale: 1.125 }
  },
  // 3. 密电
  {
    id: 'telegram:full',
    template: 'telegram',
    part: 'full',
    scale: 1.125,
    quality: 0.76,
    input: { block: { item: { template: 'telegram' }, fields: ['', '', ''] }, skin: {}, scale: 1.125 }
  },
  // 4. 航海图（封面 + 无字内页）
  {
    id: 'map:cover',
    template: 'map',
    part: 'cover',
    scale: 1.125,
    quality: 0.78,
    input: { block: { item: { template: 'map' }, fields: ['', ''] }, skin: {}, part: 'cover', scale: 1.125 }
  },
  {
    id: 'map:chart',
    template: 'map',
    part: 'chart',
    scale: 0.85,
    quality: 0.72,
    input: { block: { item: { template: 'map' }, fields: ['', ''] }, skin: {}, part: 'chart', scale: 0.85 }
  },
  // 5. 私人日记
  {
    id: 'diary:full',
    template: 'diary',
    part: 'full',
    scale: 1.25,
    quality: 0.76,
    input: { block: { item: { template: 'diary' }, fields: ['', '', ''] }, skin: {}, scale: 1.25 }
  },
  // 6. 旧日拍立得
  {
    id: 'polaroid:full',
    template: 'polaroid',
    part: 'full',
    scale: 1.125,
    quality: 0.74,
    input: { block: { item: { template: 'polaroid' }, fields: ['', '', ''] }, skin: {}, scale: 1.125 }
  },
  // 7. 塔罗牌（5 套皮肤无字牌背 + 共享高光蒙版）
  ...['古典烫金棉纸', '黑夜暗金', '冷银星图', '东方宣纸水墨', '现代全息覆膜'].map(preset => ({
    id: 'tarot:back:' + preset,
    template: 'tarot',
    part: 'back',
    scale: 0.85,
    quality: 0.74,
    skinPreset: preset,
    input: {
      block: { item: { template: 'tarot' }, fields: ['', '', '', ''] },
      skin: {},
      props: { fields: ['', '', '', ''], skin: { preset, labels: {} }, state: {}, plateScale: 0.85 }
    }
  })),
  // 8. 档案袋（5 套皮肤无字外壳）
  ...['kraft', 'cotton', 'leather', 'white', 'night'].map(preset => ({
    id: 'archive:closed:' + preset,
    template: 'archive',
    part: 'closed',
    scale: 1,
    quality: 0.76,
    skinPreset: preset,
    input: {
      block: { item: { template: 'archive' }, fields: ['', '', '', ''] },
      skin: {},
      props: { fields: ['', '', '', ''], skin: { preset, labels: {} }, state: {}, plateScale: 1, blank: true }
    }
  })),
  // 9. 热敏小票机（5 套皮肤无字机身 + 热敏纸纹 + 共享按键纹）
  ...['雾瓷白', '曜石黑', '拉丝银', '冰川薄荷', '深海蓝'].map(preset => ({
    id: 'receipt:body:' + preset,
    template: 'receipt',
    part: 'body',
    scale: 1,
    quality: 0.76,
    skinPreset: preset,
    meta: { blankBody: true },
    input: {
      block: { item: { template: 'receipt' }, fields: ['', '', '', ''] },
      skin: {},
      props: { fields: ['', '', '', ''], skin: { preset, labels: {} }, state: {}, plateScale: 1, blank: true }
    }
  })),
  // 10. 怀表（5 套材质无字表盖 + 表盘，内盖铭文按需打开再画）
  ...['古旧黄铜', '拉丝冷银', '哑光黑铁', '鎏金珐琅', '温润青玉镶嵌'].map(preset => ({
    id: 'watch:shell:' + preset,
    template: 'watch',
    part: 'shell',
    scale: 1.25,
    quality: 0.76,
    skinPreset: preset,
    input: {
      block: { item: { template: 'watch' }, fields: ['', '', '', ''] },
      skin: {},
      props: { fields: ['', '', '', ''], skin: { preset, labels: {} }, state: {}, plateScale: 1.25, blank: true }
    }
  })),
  // 11. 报纸（5 套皮肤小纸纹）
  ...['news', 'white', 'kraft', 'xuan', 'night'].map(preset => ({
    id: 'newspaper:tile:' + preset,
    template: 'newspaper',
    part: 'tile',
    scale: 1,
    quality: 0.62,
    skinPreset: preset,
    input: {
      block: { item: { template: 'newspaper' }, fields: [] },
      skin: {},
      props: { skin: { preset, labels: {} } }
    }
  })),
  // 12. 卷轴（5 套皮肤小纸纹）
  ...['parchment', 'xuan', 'cotton', 'night', 'draft'].map(preset => ({
    id: 'scroll:tile:' + preset,
    template: 'scroll',
    part: 'tile',
    scale: 1,
    quality: 0.65,
    skinPreset: preset,
    input: {
      block: { item: { template: 'scroll' }, fields: [] },
      skin: {},
      props: { skin: { preset, labels: {} } }
    }
  })),
  // 13. 手机聊天（5 套材质小壳纹）
  ...['titanium', 'graphite', 'ceramic', 'frost', 'retro'].map(preset => ({
    id: 'phone:tile:' + preset,
    template: 'phone',
    part: 'tile',
    scale: 1,
    quality: 0.68,
    skinPreset: preset,
    input: {
      block: { item: { template: 'phone' }, fields: [] },
      skin: {},
      props: { skin: { preset, labels: {} } }
    }
  })),
  // 14. 生命体征仪（5 套材质小壳纹）
  ...['white', 'black', 'grey', 'crt', 'blue'].map(preset => ({
    id: 'vitals:tile:' + preset,
    template: 'vitals',
    part: 'tile',
    scale: 1,
    quality: 0.62,
    skinPreset: preset,
    input: {
      block: { item: { template: 'vitals' }, fields: [] },
      skin: {},
      props: { skin: { preset, labels: {} } }
    }
  }))
]

const script = (await build({
  entryPoints: [WORKER_ENTRY],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  target: 'es2022'
})).outputFiles[0].text

await mkdir(OUT_DIR, { recursive: true })
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
  : {})

const manifest = { version: 2, entries: {} }
const filesWritten = new Map()
const byTemplate = new Map()
let totalBytes = 0

try {
  for (const job of JOBS) {
    const page = await browser.newPage()
    await page.addScriptTag({ content: script })
    const exported = await page.evaluate(async ({ input, quality }) => {
      let result = null
      window.postMessage = payload => { result = payload }
      self.onmessage({ data: input })
      const layers = {}
      const meta = {}
      for (const [key, val] of Object.entries(result.plates || {})) {
        if (val instanceof ImageBitmap || val instanceof HTMLCanvasElement) {
          const canvas = document.createElement('canvas')
          canvas.width = val.width
          canvas.height = val.height
          canvas.getContext('2d').drawImage(val, 0, 0)
          const data = canvas.toDataURL('image/webp', quality).split(',')[1]
          layers[key] = {
            width: val.width,
            height: val.height,
            ...(result.sizes?.[key] || {}),
            data
          }
          val.close?.()
        } else if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
          meta[key] = val
        }
      }
      return { layers, meta }
    }, { input: job.input, quality: job.quality })
    await page.close()

    const layers = {}
    for (const [key, layer] of Object.entries(exported.layers)) {
      const bytes = Buffer.from(layer.data, 'base64')
      const fullSha = sha256Hex(bytes)
      const hash = fullSha.slice(0, 16)
      const file = `${job.template}-${key}-${hash}.webp`
      if (!filesWritten.has(hash)) {
        await writeFile(path.join(OUT_DIR, file), bytes)
        filesWritten.set(hash, { file, bytes: bytes.length, sha256: fullSha })
        totalBytes += bytes.length
        byTemplate.set(job.template, (byTemplate.get(job.template) || 0) + bytes.length)
      }
      const saved = filesWritten.get(hash)
      layers[key] = {
        file: saved.file,
        width: layer.width,
        height: layer.height,
        bytes: saved.bytes,
        sha256: saved.sha256,
        ...(layer.w ? { w: layer.w, h: layer.h, d: layer.d } : {})
      }
    }
    const meta = { ...exported.meta, ...(job.meta || {}) }
    manifest.entries[job.id] = {
      template: job.template,
      part: job.part,
      scale: job.scale,
      ...(job.skinPreset ? { skinPreset: job.skinPreset } : {}),
      ...(Object.keys(meta).length ? { meta } : {}),
      layers
    }
    const entryKiB = Object.values(layers).reduce((s, l) => s + l.bytes, 0) / 1024
    console.log(`  ${job.id}: ${Object.keys(layers).length} 图层 (${entryKiB.toFixed(1)} KiB)`)
  }
} finally {
  await browser.close()
}

const keepFiles = new Set(['manifest.json', ...[...filesWritten.values()].map(v => v.file)])
for (const name of await readdir(OUT_DIR)) {
  if (!keepFiles.has(name)) await unlink(path.join(OUT_DIR, name))
}
const manifestJson = JSON.stringify(manifest, null, 2) + '\n'
await writeFile(OUT_MANIFEST_PATH, manifestJson)
if (OUT_MANIFEST_PATH !== MANIFEST_PATH) {
  await mkdir(path.dirname(MANIFEST_PATH), { recursive: true })
  await writeFile(MANIFEST_PATH, manifestJson)
}
console.log('\n各道具去重体积汇总：')
for (const [tpl, bytes] of byTemplate) {
  console.log(`  ${tpl.padEnd(10)} ${(bytes / 1024).toFixed(1)} KiB`)
}
console.log(`\n总计去重文件数：${filesWritten.size}，磁盘总大小：${(totalBytes / 1024).toFixed(1)} KiB (${(totalBytes / 1048576).toFixed(2)} MiB)`)
