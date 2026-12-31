// 纸上剧场纯预制无字图加载器：命中时直接通过浏览器 HTTP 缓存解码为 ImageBitmap（零 Worker、零 CPU 制版），
// 不在 JS 内存另建常驻缓存，位图生命周期完全由调用方引用计数管理并在释放时立即 close() 归零。

const ARCHIVE_PRESETS = { kraft: 'kraft', 牛皮档案: 'kraft', cotton: 'cotton', 旧棉纸夹: 'cotton', leather: 'leather', '深色植鞣皮+纸': 'leather', white: 'white', 现代白卡: 'white', night: 'night', 暗夜烫金: 'night' }
const TAROT_PRESETS = { cotton: '古典烫金棉纸', 古典烫金棉纸: '古典烫金棉纸', night: '黑夜暗金', 黑夜暗金: '黑夜暗金', silver: '冷银星图', 冷银星图: '冷银星图', ink: '东方宣纸水墨', 东方宣纸水墨: '东方宣纸水墨', holo: '现代全息覆膜', 现代全息覆膜: '现代全息覆膜' }
const NEWSPAPER_PRESETS = { news: 'news', 旧新闻纸: 'news', white: 'white', 现代白纸: 'white', kraft: 'kraft', 牛皮粗纤维: 'kraft', xuan: 'xuan', 宣纸水墨: 'xuan', night: 'night', gold: 'night', 暗夜烫金: 'night' }
const SCROLL_PRESETS = { parchment: 'parchment', 羊皮古卷: 'parchment', xuan: 'xuan', 宣纸水墨: 'xuan', cotton: 'cotton', 旧棉纸: 'cotton', night: 'night', midnight: 'night', 暗夜烫金: 'night', draft: 'draft', drafting: 'draft', 现代绘图纸: 'draft' }
const PHONE_PRESETS = { titanium: 'titanium', 拉丝钛: 'titanium', graphite: 'graphite', 深色磨砂: 'graphite', ceramic: 'ceramic', 陶瓷: 'ceramic', frost: 'frost', 透明半哑光: 'frost', retro: 'retro', 复古塑料: 'retro' }
const RECEIPT_NAMES = ['雾瓷白', '曜石黑', '拉丝银', '冰川薄荷', '深海蓝']
const WATCH_NAMES = ['古旧黄铜', '拉丝冷银', '哑光黑铁', '鎏金珐琅', '温润青玉镶嵌']

function resolveVitalsPreset(raw) {
  const k = String(raw || '').trim().toLowerCase()
  if (k === 'white' || k === 'black' || k === 'grey' || k === 'crt' || k === 'blue') return k
  if (/复古|绿屏|绿crt|crt|retro/.test(k)) return 'crt'
  if (/军用|哑黑|黑色|military|tactical/.test(k)) return 'black'
  if (/工业|拉丝|灰色|industrial|gray|grey/.test(k)) return 'grey'
  if (/未来|冷蓝|冰蓝|蓝色|future|blue/.test(k)) return 'blue'
  return 'white'
}

function resolveReceiptPreset(skin) {
  const raw = String(skin?.body || skin?.preset || '').trim()
  if (RECEIPT_NAMES.includes(raw)) return raw
  const idx = RECEIPT_NAMES.findIndex(n => raw && n.includes(raw))
  return idx >= 0 ? RECEIPT_NAMES[idx] : RECEIPT_NAMES[0]
}

function resolveWatchPreset(skin) {
  const n = String(skin?.preset || '').toLowerCase()
  if (/玉|翠|jade/.test(n)) return WATCH_NAMES[4]
  if (/珐|琅|鎏|金|gold|enamel/.test(n)) return WATCH_NAMES[3]
  if (/黑|铁|炭|iron|black/.test(n)) return WATCH_NAMES[2]
  if (/银|鋼|钢|极简|现代|silver|steel/.test(n)) return WATCH_NAMES[1]
  return WATCH_NAMES[0]
}

function hasCustomTextures(props) {
  return !!(props?.textures && Object.values(props.textures).some(Boolean))
}

function emptyLabels(labels) {
  if (!labels || typeof labels !== 'object') return true
  return Object.values(labels).every(v => !v)
}

export function canUsePrints() {
  return (
    typeof __DSH_PAPER_PRINTS__ === 'object' &&
    !!__DSH_PAPER_PRINTS__?.entries &&
    typeof __DSH_PRINT_PREFIX__ === 'string' &&
    typeof fetch === 'function' &&
    typeof createImageBitmap === 'function' &&
    typeof location !== 'undefined' &&
    /^https?:$/i.test(location.protocol)
  )
}

export function matchPrintEntry({ block, props, part }) {
  if (!canUsePrints()) return null
  const entries = __DSH_PAPER_PRINTS__.entries
  const template = block?.item?.template
  if (template === 'letter') {
    const mode = part === 'closed' || part === 'open' ? part : 'full'
    return entries['letter:' + mode] || null
  }
  if (template === 'ticket') return entries['ticket:full'] || null
  if (template === 'telegram') return entries['telegram:full'] || null
  if (template === 'map') {
    if (part === 'cover') return entries['map:cover'] || null
    if (part === 'chart') return entries['map:chart'] || null
    const c = entries['map:cover'], ch = entries['map:chart']
    return c && ch ? { ...ch, layers: { ...c.layers, ...ch.layers } } : null
  }
  if (template === 'diary') return entries['diary:full'] || null
  if (template === 'polaroid') return entries['polaroid:full'] || null

  if (!props) return null
  const presetRaw = props.skin?.preset || ''
  if (template === 'newspaper') {
    return entries['newspaper:tile:' + (NEWSPAPER_PRESETS[presetRaw] || 'news')] || null
  }
  if (template === 'scroll') {
    return entries['scroll:tile:' + (SCROLL_PRESETS[presetRaw] || 'parchment')] || null
  }
  if (template === 'phone') {
    return entries['phone:tile:' + (PHONE_PRESETS[presetRaw] || 'titanium')] || null
  }
  if (template === 'vitals') {
    return entries['vitals:tile:' + resolveVitalsPreset(presetRaw)] || null
  }

  // 以下 4 个通用道具若配置了自定义表面纹理，由组件原版引擎亲自融合贴图，不使用默认无字底图覆盖。
  if (hasCustomTextures(props)) return null

  if (template === 'tarot') {
    if (props.state?.open) return null
    const emblem = props.skin?.emblem
    if (emblem && emblem !== 'compass') return null
    if (!emptyLabels(props.skin?.labels)) return null
    return entries['tarot:back:' + (TAROT_PRESETS[presetRaw] || '古典烫金棉纸')] || null
  }
  if (template === 'archive') {
    return entries['archive:closed:' + (ARCHIVE_PRESETS[presetRaw] || 'kraft')] || null
  }
  if (template === 'receipt') {
    return entries['receipt:body:' + resolveReceiptPreset(props.skin)] || null
  }
  if (template === 'watch') {
    const emblem = props.skin?.emblem
    if (emblem && emblem !== 'compass') return null
    if (!emptyLabels(props.skin?.labels)) return null
    return entries['watch:shell:' + resolveWatchPreset(props.skin)] || null
  }
  return null
}

export async function loadPrintEntry(entry, signal) {
  const prefix = __DSH_PRINT_PREFIX__
  const plates = {}
  const opened = []
  try {
    await Promise.all(Object.entries(entry.layers).map(async ([key, layer]) => {
      const res = await fetch(prefix + encodeURIComponent(layer.file), {
        credentials: 'same-origin',
        signal
      })
      if (!res.ok) throw new Error('预制图请求失败：' + res.status)
      const blob = await res.blob()
      if (signal?.aborted) return
      const bitmap = await createImageBitmap(blob)
      opened.push(bitmap)
      if (signal?.aborted) {
        bitmap.close()
        return
      }
      if (layer.w) Object.assign(bitmap, { w: layer.w, h: layer.h, d: layer.d })
      plates[key] = bitmap
    }))
    if (signal?.aborted) {
      for (const b of opened) b.close()
      return null
    }
    if (entry.meta) Object.assign(plates, entry.meta)
    return plates
  } catch (err) {
    for (const b of opened) {
      try { b.close() } catch {}
    }
    throw err
  }
}
