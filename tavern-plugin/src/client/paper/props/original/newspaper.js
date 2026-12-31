// universal-newspaper-fixed.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

const { PI, sin, cos, abs, round, floor, ceil, min, max, exp, hypot } = Math,
  TAU = PI * 2
const clamp = (x, a = 0, b = 1) => max(a, min(b, x)),
  mix = (a, b, t) => a + (b - a) * t,
  smooth = (t) => t * t * (3 - 2 * t)
const song = 'Georgia,"Songti SC",STSong,"Noto Serif CJK SC","Source Han Serif SC",SimSun,serif',
  sans = 'Arial,"PingFang SC","Microsoft YaHei",sans-serif',
  mono = '"Courier New",monospace'
function rng(s) {
  return () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296
}
function canvas(w, h) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
function release(c) {
  if (c) {
    c.width = 0
    c.height = 0
  }
}
function box(g, x, y, w, h, c) {
  g.fillStyle = c
  g.fillRect(x, y, w, h)
}
function line(g, x, y, X, Y, c, w = 1) {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(X, Y)
  g.strokeStyle = c
  g.lineWidth = w
  g.stroke()
}
function ring(g, x, y, r, c, w = 1, fill = false) {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  if (fill) {
    g.fillStyle = c
    g.fill()
  } else {
    g.strokeStyle = c
    g.lineWidth = w
    g.stroke()
  }
}
// 渐变必须同时传入位置和颜色；否则第一张图板的罩染就会中断整个制版流程。
function grad(g, x, y, X, Y, ...a) {
  const f = g.createLinearGradient(x, y, X, Y)
  a.forEach((c, i) => f.addColorStop(i / (a.length - 1), c))
  return f
}
function local(g, fn) {
  g.save()
  try {
    fn()
  } finally {
    g.restore()
  }
}
function drawImage(g, im, x, y, w, h, contain = false) {
  const a = im.naturalWidth || im.width,
    b = im.naturalHeight || im.height
  if (!a || !b) return false
  const d = (contain ? min : max)(w / a, h / b)
  g.save()
  try {
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    g.drawImage(im, x + (w - a * d) / 2, y + (h - b * d) / 2, a * d, b * d)
    return true
  } catch {
    return false
  } finally {
    g.restore()
  }
}
// 一、微纹理预设。纤维长度、施胶、帘纹、折线深度、透色与弯曲刚度独立控制。
const presets = {
  news: {
    name: '旧新闻纸',
    base: '#e6d5ac',
    ink: '#28251e',
    spot: '#963b29',
    edge: '#96754e',
    fiber: 6,
    rough: 0.89,
    bend: 0.89,
    shine: 0.15,
    crease: 0.2,
    seed: 401,
  },
  white: {
    name: '现代白纸',
    base: '#f8f8f5',
    ink: '#102434',
    spot: '#13667e',
    edge: '#a8b5b8',
    fiber: 2,
    rough: 0.25,
    bend: 0.58,
    shine: 0.23,
    crease: 0.11,
    seed: 509,
  },
  kraft: {
    name: '牛皮粗纤维',
    base: '#c99c66',
    ink: '#352113',
    spot: '#722a1f',
    edge: '#785233',
    fiber: 21,
    rough: 1.4,
    bend: 0.46,
    shine: 0.1,
    crease: 0.28,
    seed: 631,
  },
  xuan: {
    name: '宣纸水墨',
    base: '#f0ead8',
    ink: '#1c2d2e',
    spot: '#ac3829',
    edge: '#b09d7d',
    fiber: 29,
    rough: 0.64,
    bend: 1.17,
    shine: 0.09,
    crease: 0.16,
    seed: 746,
  },
  gold: {
    name: '暗夜烫金',
    base: '#19202b',
    ink: '#f4e6c9',
    spot: '#e7bd71',
    edge: '#090c12',
    fiber: 7,
    rough: 0.6,
    bend: 0.65,
    shine: 0.32,
    crease: 0.3,
    seed: 863,
  },
}
const badges = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
const defaults = { header: '新 闻 纸', stamp: '特 印', seal: '藏', subtitle: '图 文 版' }
function skinOf(value = {}) {
  const key = Object.keys(presets).find((k) => k === value.preset || presets[k].name === value.preset) || 'news'
  return {
    ...presets[key],
    key,
    emblem: badges.includes(value.emblem) ? value.emblem : 'compass',
    labels: { ...defaults, ...value.labels },
    family: key === 'white' ? sans : song,
  }
}
// 尾键从右向左剥离，不拆正文中的普通等号。解析结果可直接交给 update。
function parseNewspaper(mark) {
  let s = String(mark ?? '')
    .trim()
    .replace(/^【/, '')
    .replace(/】$/, '')
  const a = s.split(/[|｜]/).map((s) => s.trim())
  if (a[0] === '报纸') a.shift()
  const skin = { labels: {} },
    names = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副题: 'subtitle' },
    seen = new Set()
  while (a.length) {
    const m = a[a.length - 1].match(/^(风格|徽章|抬头|印章|封条|副题)\s*[=＝]\s*([\s\S]*)$/)
    if (!m) break
    a.pop()
    const k = m[1],
      v = m[2].trim()
    if (seen.has(k)) continue
    seen.add(k)
    if (k === '风格') skin.preset = v
    else if (k === '徽章') skin.emblem = v
    else skin.labels[names[k]] = v
  }
  return { fields: [a[0] || '', a[1] || '', a[2] || '', a.slice(3).join('｜')], skin }
}
const tiles = new Map()
function grain(s) {
  if (tiles.has(s.key)) return tiles.get(s.key)
  const c = canvas(384, 384),
    g = c.getContext('2d'),
    r = rng(s.seed),
    gold = s.key === 'gold',
    xuan = s.key === 'xuan',
    kraft = s.key === 'kraft'
  // 只在首次使用该纸种时制版。微粒、纤维、纸帘与箔屑不参与逐帧运算。
  for (let i = 0; i < 23500; i++) {
    g.globalAlpha = r() * 0.116 * s.rough
    box(g, r() * 384, r() * 384, 0.4 + r() * 1.65, 0.6 + r() * 1.22, r() < 0.5 ? '#fffbe4' : '#38291f')
  }
  for (let i = 0; i < (kraft ? 3000 : 1750); i++) {
    const x = r() * 384,
      y = r() * 384,
      d = s.fiber * (0.1 + r()),
      a = xuan ? r() * TAU : r() * 2.1 - 1.05
    g.globalAlpha = (0.024 + r() * 0.118) * s.rough
    g.strokeStyle = r() < 0.46 ? '#fffae6' : '#462c16'
    g.lineWidth = 0.38 + r() * (kraft ? 1.6 : 0.85)
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + d * cos(a) * 0.55, y + d * sin(a) * 0.55 + r() * 2, x + d * cos(a), y + d * sin(a))
    g.stroke()
  }
  g.globalAlpha = 1
  if (xuan || s.key === 'white') {
    for (let i = 0; i < 384; i += xuan ? 8 : 4) line(g, 0, i, 384, i, xuan ? '#796b5113' : '#829aac09', 0.8)
    if (xuan) for (let i = 0; i < 384; i += 96) line(g, i, 0, i, 384, '#907b5b16', 2)
  }
  if (gold)
    for (let i = 0; i < 360; i++) {
      const x = 384 * r(),
        y = 384 * r()
      line(g, x, y, x + r() * 2, y - r() * 1.5, '#ffd58365', r() + 0.25)
    }
  if (s.key === 'news' || kraft)
    for (let i = 0; i < 110; i++) {
      const x = r() * 384,
        y = r() * 384,
        b = r() * 3.2 + 0.3
      ring(g, x, y, b, '#713a1411', 1, true)
      ring(g, x + 0.2, y, b * 0.3, '#79471c22', 1, true)
    }
  tiles.set(s.key, c)
  return c
}
// 只接受已提供的图像对象或内联资源；从不接管宿主图像的所有权。
async function texture(src) {
  try {
    if (!src) return null
    let im = src
    if (typeof src === 'string') {
      if (!isLocalImageUrl(src)) return null
      im = new Image()
      im.src = src
    } else if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap)
      return src.width && src.height ? src : null
    else if (!(src instanceof HTMLImageElement)) return null
    if (!im.complete || !im.naturalWidth) {
      if (im.decode) await im.decode()
      else if (!im.complete)
        await new Promise((res, rej) => {
          im.addEventListener('load', res, { once: true })
          im.addEventListener('error', rej, { once: true })
        })
    }
    return im.naturalWidth ? im : null
  } catch {
    return null
  }
}
// 二、公共徽章。全部在直径 100 的局部坐标内绘制，不把任何文字当作矢量图标。
function badge(g, s, im, x, y, r, color = s.ink) {
  if (!im && s.emblem === 'none') return
  local(g, () => {
    g.translate(x, y)
    g.scale(r / 50, r / 50)
    if (im && drawImage(g, im, -50, -50, 100, 100, true)) return
    const k = s.emblem
    if (k === 'none') return
    g.strokeStyle = g.fillStyle = color
    g.lineWidth = 3.1
    g.lineJoin = 'round'
    g.lineCap = 'round'
    const path = (p, fill = false) => {
      const a = new Path2D(p)
      fill ? g.fill(a) : g.stroke(a)
    }
    const rays = (n, fn) => {
      for (let i = 0; i < n; i++)
        local(g, () => {
          g.rotate((i * TAU) / n)
          fn(i)
        })
    }
    const star = (n, a, b) => {
      g.beginPath()
      for (let i = 0; i < 2 * n; i++) {
        const t = (i * PI) / n,
          d = i % 2 ? b : a
        g.lineTo(sin(t) * d, -cos(t) * d)
      }
      g.closePath()
      g.fill()
    }
    switch (k) {
      case 'compass':
        ring(g, 0, 0, 34, color, 1.7)
        rays(32, (i) => line(g, 0, -36, 0, i % 4 ? -39 : -44, color, 1.4))
        rays(8, (i) => {
          const d = i % 2 ? 30 : 49
          path(`M0 0L-7 -7L0 -${d}Z`, true)
          path(`M0 -${d}L7 -7`)
        })
        break
      case 'star':
        star(5, 47, 20)
        break
      case 'anchor':
        ring(g, 0, -33, 10, color, 5)
        g.lineWidth = 6
        path('M0 -22V39M-23 -14H23M-39 5Q-33 34 0 41Q33 34 39 5')
        path('M-46 21L-40 -3L-24 15ZM46 21L40 -3L24 15Z', true)
        break
      case 'wing':
        for (const a of [-1, 1])
          local(g, () => {
            g.scale(a, 1)
            path('M3 21Q8 -18 49 -25Q43 -9 15 -2Q34 -4 42 -8Q36 7 14 10L32 8Q23 24 3 26Z', true)
          })
        ring(g, 0, -10, 8, color, 1, true)
        break
      case 'crown':
        path('M-43 -25L-19 -6L0 -36L19 -6L43 -25L33 20H-33Z', true)
        line(g, -32, 30, 32, 30, color, 6)
        for (const a of [-1, 0, 1]) ring(g, 43 * a, a ? -31 : -41, 4, color, 1, true)
        break
      case 'seal':
        ring(g, 0, 0, 37, color, 3)
        rays(24, () => line(g, 0, -40, 0, -46, color, 4))
        star(8, 28, 10)
        break
      case 'gear':
        ring(g, 0, 0, 30, color, 14)
        rays(12, () => box(g, -6, -46, 12, 13, color))
        ring(g, 0, 0, 11, color, 5)
        break
      case 'crest':
        path('M0 -44Q16 -32 38 -31L34 7Q27 32 0 46Q-27 32 -34 7L-38 -31Q-16 -32 0 -44Z')
        path('M-27 -21L0 -32V0H-24ZM0 0H24Q21 19 0 32Z', true)
        break
    }
  })
}
// 三、离屏图板。以 600 × 800 排版单位印刷；视口改变时按阅读字号重新计量。
const W = 600,
  H = 800,
  half = 400
function font(size, f = song, weight = 500) {
  return `${weight} ${size}px ${f}`
}
function text(g, v, x, y, size, color, align = 'center', family = song, bold = 600, limit = Infinity) {
  if (v == null || v === '') return
  g.textAlign = align
  g.textBaseline = 'middle'
  g.font = font(size, family, bold)
  g.fillStyle = color
  if (isFinite(limit) && g.measureText(v).width > limit) g.fillText(v, x, y, limit)
  else g.fillText(v, x, y)
}
const closeP = /^[，。；：！？、》〉】」』〕〗）”’…,.!?:;%)\]}]/u,
  openP = /[《〈【「『〔〖（“‘(\[{]$/u,
  latin = /[a-zA-Z0-9_À-ɏ]/u
const segmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
function glyphs(t) {
  return segmenter ? Array.from(segmenter.segment(t), (a) => a.segment) : Array.from(t)
}
// 根据实际字体宽度寻找断点；尽量不拆英文词、不把开引号留在行尾或闭标点挤到行首。
function reflow(g, t, width, indent = 0) {
  const rows = []
  let offset = 0
  for (const para of t.split('\n')) {
    const a = glyphs(para)
    let i = 0
    while (i < a.length) {
      while (i < a.length && /^\s+$/.test(a[i])) {
        offset += a[i].length
        i++
      }
      if (i === a.length) break
      const pad = i === 0 ? indent : 0,
        w = width - pad
      let j = i,
        b = ''
      while (j < a.length) {
        const next = b + a[j]
        if (j > i && g.measureText(next).width > w + 0.01) break
        b = next
        j++
      }
      if (j < a.length) {
        if (latin.test(a[j - 1]) && latin.test(a[j])) {
          let k = j
          while (k > i && latin.test(a[k - 1])) k--
          if (k > i) j = k
        }
        while (j > i + 1 && (openP.test(a[j - 1]) || closeP.test(a[j]))) j--
        if (j === i + 1 && closeP.test(a[j])) j++
      }
      const raw = a.slice(i, j).join('')
      rows.push({ v: raw.trimEnd(), pad, offset, last: j === a.length })
      offset += raw.length
      i = j
    }
    offset++
  }
  return rows
}
function fitting(g, t, width, height, top, bottom, family, weight = 900) {
  if (!t) return { rows: [], size: 0, h: 0 }
  let size = top,
    rows
  for (;;) {
    g.font = font(size, family, weight)
    rows = reflow(g, t, width)
    if (size <= bottom || rows.length * size * 1.16 <= height) break
    size = max(bottom, size - 2)
  }
  const n = max(1, floor(height / (size * 1.16))),
    extra = rows[n]?.offset
  rows = rows.slice(0, n)
  if (extra != null) {
    let v = glyphs(rows[n - 1].v)
    while (v.length && g.measureText(v.join('') + '…').width > width) v.pop()
    rows[n - 1].v = v.join('') + '…'
  }
  return { rows, size, h: rows.length * size * 1.16, extra }
}
function head(g, a, x, y, w, s, color = s.ink) {
  a.rows.forEach((r, i) =>
    text(g, r.v, x, y + (i + 0.5) * a.size * 1.16, a.size, color, 'center', s.family, 900, w),
  )
}
function compose(g, fields, s, cssW) {
  const [name, date, title, body] = fields
  const cols = cssW < 510 ? 2 : 3,
    margin = 23,
    gutter = 19,
    inner = W - 2 * margin,
    cw = (inner - (cols - 1) * gutter) / cols
  const fs = clamp(round((15.8 * W) / cssW), 16, 33),
    lh = round(fs * 1.54)
  const headline = fitting(g, title, inner, 143, 54, max(27, fs), s.family)
  let copy = body
  if (headline.extra != null) copy = title.slice(headline.extra) + '\n' + body
  g.font = font(fs, s.family, 500)
  const rows = reflow(g, copy, cw, fs * 0.85),
    pages = []
  let idx = 0
  do {
    const first = !pages.length,
      bar = first ? (name ? 114 : 56) : 71,
      top = first ? bar + headline.h + (title ? 20 : 8) : bar,
      iw = cols === 3 ? cw * 2 + gutter : cw,
      ih = first ? min(236, round(iw * 0.69)) : 0
    const chunks = [],
      start = idx
    for (let col = 0; col < cols; col++) {
      const x = margin + col * (cw + gutter),
        y = top + (first && col < cols - 1 ? ih + 25 : 0),
        count = max(0, floor((751 - y) / lh))
      const list = rows.slice(idx, idx + count)
      idx += list.length
      chunks.push({ x, y, list })
    }
    pages.push({ first, bar, top, iw, ih, chunks, offset: rows[start]?.offset || 0 })
    if (idx === start) break
  } while (idx < rows.length)
  return { pages, headline, fs, lh, cw, margin, inner, cols, gutter }
}
function printRow(g, r, x, y, cw, fs, s) {
  const width = cw - r.pad
  g.font = font(fs, s.family, 500)
  g.fillStyle = s.ink
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  const w = g.measureText(r.v).width
  if (!r.last && w < width && w > 0.76 * width && !latin.test(r.v)) {
    const a = glyphs(r.v),
      add = (width - w) / max(1, a.length - 1)
    let u = x + r.pad
    for (const c of a) {
      g.fillText(c, u, y)
      u += g.measureText(c).width + add
    }
  } else g.fillText(r.v, x + r.pad, y, width)
}
// 无照片时的通用铜版画：日轮、平行刻线、远近山脊、树影和水面。
function engraving(g, s) {
  const r = rng(984)
  box(g, 0, 0, 640, 400, s.base)
  for (let y = 4; y < 253; y += 4) line(g, 0, y, 640, y, s.ink, 0.52)
  ring(g, 422, 113, 66, s.base, 1, true)
  ring(g, 422, 113, 57, s.spot, 1, true)
  for (let j = 0; j < 4; j++) {
    const h = 127 + j * 36,
      base = 257 + j * 6
    let last = 0
    for (let x = 0; x < 642; x += 2) {
      const y = h + sin(x / (43 + j * 12) + j) * 31 + cos(x / 23 + j * 6) * 12 + sin(x / 6) * 3 + r() * 5
      line(g, x, y, x, base, s.base, 2.6)
      line(g, x, y, x, base, s.ink, (0.62 + j * 0.38) * (r() * 0.4 + 0.78))
      if (x) line(g, x - 2, last, x, y, s.ink, 1)
      last = y
    }
  }
  for (let i = 0; i < 710; i++) {
    const x = r() * 640,
      y = 279 + r() * 121
    line(g, x, y, x + r() * 46, y, s.ink, r() * 0.97)
  }
  for (const side of [1, -1])
    local(g, () => {
      if (side < 0) {
        g.translate(640, 0)
        g.scale(-1, 1)
      }
      for (let i = 0; i < 52; i++) {
        const x = r() * 190,
          y = 351 - x * 0.34 + r() * 22,
          h = (48 + r() * 146) * (1 - x / 245)
        line(g, x, y - h, x, y, s.ink, 1.8)
        for (let z = 2; z < h; z += 2.6) {
          const X = x + (r() - 0.5) * z * 0.51
          line(g, x, y - h + z, X, y - h + z + abs(X - x) * 0.8, s.ink, 2.3)
        }
      }
    })
  for (let i = 0; i < 6; i++) {
    const x = 160 + r() * 122,
      y = 45 + r() * 37
    line(g, x - 8, y - 4, x, y, s.ink, 1.6)
    line(g, x, y, x + 7, y - 5, s.ink, 1.6)
  }
}
function imageBlock(g, s, im, x, y, w, h) {
  local(g, () => {
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    if (!im || !drawImage(g, im, x, y, w, h)) {
      const d = max(w / 640, h / 400)
      g.translate(x + (w - 640 * d) / 2, y + (h - 400 * d) / 2)
      g.scale(d, d)
      engraving(g, s)
    }
  })
  local(g, () => {
    g.globalAlpha = s.key === 'white' ? 0.028 : 0.105
    box(g, x, y, w, h, s.base)
    g.globalAlpha = s.key === 'white' ? 0.07 : 0.17
    for (let a = 1; a < h; a += 2.3) line(g, x, y + a, x + w, y + a, s.ink, 0.39)
    g.globalAlpha = 0.62
    g.strokeStyle = s.ink
    g.lineWidth = 1
    g.strokeRect(x - 1.9, y - 1.9, w + 3.8, h + 3.8)
  })
}
function seal(g, s, x, y, size) {
  const v = s.labels.seal
  if (!v) return
  local(g, () => {
    g.translate(x, y)
    g.rotate(-0.085)
    g.globalAlpha = 0.89
    box(g, -size / 2, -size / 2, size, size, s.spot)
    g.strokeStyle = s.base
    g.lineWidth = 0.8
    g.strokeRect(-size / 2 + 2, -size / 2 + 2, size - 4, size - 4)
    text(g, v, 0, 0.6, size * 0.64, s.base, 'center', song, 900, size * 0.77)
  })
}
function stamp(g, s, x, y, w) {
  if (!s.labels.stamp) return
  local(g, () => {
    g.translate(x, y)
    g.rotate(-0.128)
    g.globalAlpha = 0.88
    const h = w * 0.402
    g.strokeStyle = s.spot
    g.lineWidth = 1.8
    g.strokeRect(-w / 2, -h / 2, w, h)
    g.lineWidth = 0.6
    g.strokeRect(-w / 2 + 3, -h / 2 + 3, w - 6, h - 6)
    text(g, s.labels.stamp, 0, 0.7, h * 0.57, s.spot, 'center', song, 900, w - 10)
  })
}
function mast(g, s, im, name, x, y, w, h) {
  const has = im || s.emblem !== 'none',
    r = has ? h * 0.35 : 0
  if (!name) {
    badge(g, s, im, x + w / 2, y + h / 2, r, s.spot)
    return
  }
  const maxW = w - (has ? r * 2 + 12 : 0)
  let size = h * 0.84
  g.font = font(size, s.family, 900)
  const raw = g.measureText(name).width
  size *= min(1, maxW / max(1, raw))
  size = max(h * 0.4, size)
  g.font = font(size, s.family, 900)
  const tw = min(maxW, g.measureText(name).width),
    left = x + (w - tw - (has ? 2 * r + 12 : 0)) / 2
  if (has) badge(g, s, im, left + r, y + h / 2, r, s.spot)
  const foil = s.key === 'gold' ? grad(g, 0, y, 0, y + h, '#a67d3d', '#fff2b2', '#d99b43', '#ffeab0') : s.ink
  text(g, name, left + (has ? r * 2 + 12 : 0) + tw / 2, y + h * 0.54, size, foil, 'center', s.family, 900, maxW)
}
function rules(g, s, x, y, w) {
  box(g, x, y, w, 2.8, s.ink)
  box(g, x, y + 5, w, 0.86, s.ink)
}
function footer(g, s, i, n) {
  line(g, 23, 759, 577, 759, s.ink, 1.1)
  text(g, s.labels.header, 24, 777, 13, s.ink, 'left', song, 600, 190)
  text(
    g,
    `${String(i + 1).padStart(2, '0')}  /  ${String(n).padStart(2, '0')}`,
    300,
    778,
    15,
    s.ink,
    'center',
    mono,
    700,
    155,
  )
  text(g, s.labels.subtitle, 576, 777, 13, s.spot, 'right', song, 700, 190)
}
// 纸基与印刷分离；上传纸纹先铺满，随后罩读字底色，最后统一压痕、磨边。
function paper(g, s, im) {
  box(g, 0, 0, W, H, s.base)
  if (im && drawImage(g, im, 0, 0, W, H)) {
    local(g, () => {
      g.globalAlpha = s.key === 'gold' ? 0.71 : 0.52
      box(g, 0, 0, W, H, s.base)
    })
  }
  const r = rng(s.seed + 100)
  if (s.key === 'news' || s.key === 'xuan' || s.key === 'kraft') {
    for (let j = 0; j < 53; j++) {
      const x = r() * W,
        y = r() * H,
        d = 20 + r() * 118
      const f = g.createRadialGradient(x, y, 0, x, y, d)
      f.addColorStop(0, j % 2 ? '#fffdf523' : '#8041190c')
      f.addColorStop(1, '#aa693300')
      box(g, x - d, y - d, 2 * d, 2 * d, f)
    }
  }
  if (s.key === 'news') {
    for (let i = 0; i < 80; i++) {
      const x = i % 2 ? r() * 17 : W - r() * 17,
        y = r() * H
      ring(g, x, y, r() * 5, '#93512112', 0.65, true)
    }
  }
}
function finish(g, s, height, full) {
  const r = rng(s.seed * 3)
  local(g, () => {
    g.scale(0.59, 0.59)
    g.fillStyle = g.createPattern(grain(s), 'repeat')
    g.fillRect(0, 0, W / 0.59, height / 0.59)
  })
  local(g, () => {
    g.globalAlpha = s.rough * 0.22
    box(g, 0, 0, W, height, grad(g, 0, 0, W, height, '#fff7df66', '#5b412a1f', '#fffbe46a', '#30211432'))
  })
  const fold = (length, sign) =>
    local(g, () => {
      g.globalAlpha = s.crease
      g.scale(sign, 1)
      box(
        g,
        -21,
        0,
        44,
        length,
        grad(
          g,
          -21,
          0,
          23,
          0,
          '#24170900',
          '#34271a26',
          '#39241188',
          '#24180ddc',
          '#fffbeecc',
          '#fffcef46',
          '#fffefa00',
        ),
      )
      line(g, -0.65, 0, -0.65, length, '#311e10', 1.25)
      line(g, 0.8, 0, 0.8, length, '#fffef3', 1.65)
      for (let i = 0; i < length; i += 1 + r() * 5)
        line(g, r() * 2 - 1, i, r() * 2 - 1, i + 2, r() < 0.4 ? '#1d130a' : '#ffffff', r() * 1.6)
    })
  local(g, () => {
    g.translate(300, 0)
    fold(height, 1)
  })
  if (full)
    local(g, () => {
      g.translate(600, 400)
      g.rotate(PI / 2)
      fold(600, -1)
    })
  for (let j = 0; j < 4; j++)
    local(g, () => {
      const len = j % 2 ? height : W
      g.translate(j === 1 || j === 2 ? W : 0, j >= 2 ? height : 0)
      g.rotate((j * PI) / 2)
      g.globalAlpha = 0.25 * s.rough
      box(g, 0, 0, len, 13, grad(g, 0, 0, 0, 13, s.edge, '#8d62231c', '#fff0c900'))
      g.globalAlpha = 0.58
      line(g, 0, 0, len, 0, s.edge, 1.5)
      for (let x = 0; x < len; x += 0.5 + r() * 3) {
        const d = (r() < 0.038 ? 4.4 : 1.35) * r() * s.rough
        line(g, x, 0, x + 0.6, d, r() < 0.56 ? s.edge : '#fff7dc', 0.45 + r())
      }
    })
}
function plate(h, d, fn) {
  const c = canvas(round(W * d), round(h * d)),
    g = c.getContext('2d')
  g.scale(c.width / W, c.height / h)
  g.imageSmoothingQuality = 'high'
  fn(g)
  return c
}
function plates(fields, s, tex, layout, index, d) {
  const [name, date, title] = fields,
    { headline, fs, lh, cw, pages, inner, margin, gutter } = layout,
    p = pages[index],
    { labels: L } = s
  const num = String(index + 1).padStart(2, '0')
  const front = plate(H, d, (g) => {
    paper(g, s, tex.paper)
    if (p.first) {
      text(g, L.header, 23, 21, 14, s.spot, 'left', s.family, 800, 153)
      text(g, date, 300, 21, 14, s.ink, 'center', s.family, 600, 238)
      text(g, L.subtitle, 577, 21, 14, s.ink, 'right', s.family, 700, 145)
      line(g, 23, 34, 577, 34, s.ink, 0.9)
      if (name) {
        mast(g, s, tex.emblem, name, 79, 35, 442, 65)
        stamp(g, s, 528, 69, 74)
        seal(g, s, 48, 68, 32)
      }
      rules(g, s, 23, p.bar - 10, 554)
      head(g, headline, 300, p.bar + 2, inner, s)
      if (title) line(g, 23, p.top - 9, 577, p.top - 9, s.ink, 0.85)
      imageBlock(g, s, tex.face, margin, p.top + 2, p.iw - 1, p.ih - 3)
      text(g, L.subtitle, margin, p.top + p.ih + 11, 11.5, s.spot, 'left', s.family, 700, p.iw * 0.61)
      line(g, margin + p.iw * 0.65, p.top + p.ih + 11, margin + p.iw, p.top + p.ih + 11, s.ink, 0.7)
    } else {
      badge(g, s, tex.emblem, 41, 34, 18, s.spot)
      text(g, name, 68, 33, 25, s.ink, 'left', s.family, 900, 214)
      text(g, title || date, 574, 34, 18, s.ink, 'right', s.family, 700, 276)
      rules(g, s, 23, 57, 554)
    }
    for (let k = 0; k < p.chunks.length; k++) {
      const b = p.chunks[k]
      if (k) {
        const top = max(p.chunks[k - 1].y, b.y)
        if (p.chunks[k - 1].list.length || b.list.length)
          line(g, b.x - gutter / 2, top, b.x - gutter / 2, 747, s.ink, 0.58)
        if (p.first && k === p.chunks.length - 1)
          line(g, b.x - gutter / 2, p.top, b.x - gutter / 2, top, s.ink, 0.58)
      }
      b.list.forEach((v, j) => printRow(g, v, b.x, b.y + (j + 0.51) * lh, cw, fs, s))
    }
    if (!p.chunks.some((b) => b.list.length)) {
      badge(g, s, tex.emblem, 300, 601, 60, s.spot)
      stamp(g, s, 466, 682, 100)
    }
    footer(g, s, index, pages.length)
    finish(g, s, H, true)
  })
  // 横向内折是背面下半版倒置后的真实贴图；反转整张纸时可看到对应的印刷。
  const spread = plate(half, d, (g) => {
    paper(g, s, tex.paper)
    text(g, L.header, 21, 20, 13, s.spot, 'left', s.family, 800, 152)
    text(g, date, 578, 20, 14, s.ink, 'right', s.family, 600, 300)
    line(g, 20, 34, 580, 34, s.ink, 0.9)
    mast(g, s, tex.emblem, name, 80, 37, 440, 62)
    rules(g, s, 20, 101, 560)
    imageBlock(g, s, tex.face, 22, 120, 262, 235)
    line(g, 299, 119, 299, 357, s.ink, 0.75)
    const t = fitting(g, title, 260, 133, 38, 23, s.family)
    head(g, t, 445, 122, 260, s)
    const y = 132 + t.h
    line(g, 317, y, 574, y, s.spot, 1.6)
    g.font = font(18, s.family, 500)
    const excerpt = p.chunks
      .flatMap((b) => b.list)
      .map((a) => a.v)
      .join(' ')
    reflow(g, excerpt.slice(0, 350), 258)
      .slice(0, max(0, floor((354 - y) / 26)))
      .forEach((r, i) => printRow(g, r, 317, y + 17 + i * 26, 258, 18, s))
    if (!excerpt) stamp(g, s, 453, 310, 99)
    line(g, 20, 368, 580, 368, s.ink, 1.2)
    text(g, L.subtitle, 21, 382, 13, s.ink, 'left', s.family, 700, 220)
    text(g, num, 576, 382, 15, s.spot, 'right', mono, 800)
    finish(g, s, half, false)
  })
  const reverse = plate(H, d, (g) => {
    paper(g, s, tex.paper)
    text(g, L.header, 15, 20, 11, s.spot, 'left', s.family, 800, 100)
    text(g, date, 284, 20, 11.5, s.ink, 'right', s.family, 600, 163)
    line(g, 14, 32, 286, 32, s.ink, 0.9)
    mast(g, s, tex.emblem, name, 17, 34, 266, 58)
    rules(g, s, 14, 95, 272)
    imageBlock(g, s, tex.face, 16, 112, 268, 142)
    const t = fitting(g, title, 269, 90, 31, 18, s.family)
    head(g, t, 150, 264 + (90 - t.h) / 2, 269, s)
    if (!title) badge(g, s, tex.emblem, 150, 308, 31, s.spot)
    line(g, 14, 355, 286, 355, s.ink, 0.9)
    text(g, L.subtitle, 16, 373, 12, s.ink, 'left', s.family, 700, 184)
    stamp(g, s, 249, 373, 59)
    // 右侧校样栏与左侧封面共用同一张背版。
    line(g, 314, 17, 314, 382, s.ink, 0.85)
    line(g, 318, 17, 318, 382, s.ink, 0.55)
    text(g, L.subtitle, 331, 32, 15, s.spot, 'left', s.family, 800, 160)
    text(g, num, 576, 33, 18, s.ink, 'right', mono, 800)
    rules(g, s, 331, 51, 246)
    const excerpt = p.chunks
      .flatMap((b) => b.list)
      .map((v) => v.v)
      .join(' ')
    g.font = font(17, s.family, 500)
    const rows = reflow(g, excerpt.slice(0, 440), 246).slice(0, 10)
    rows.forEach((r, i) => printRow(g, r, 331, 77 + i * 25, 246, 17, s))
    if (!rows.length) badge(g, s, tex.emblem, 450, 197, 65, s.spot)
    line(g, 331, 324, 577, 324, s.ink, 0.8)
    seal(g, s, 350, 353, 31)
    text(g, name, 574, 354, 21, s.ink, 'right', s.family, 900, 190)
    finish(g, s, 400, false)
    local(g, () => {
      g.translate(600, 800)
      g.rotate(PI)
      g.drawImage(spread, 0, 0, W, half)
    })
    box(g, 0, 391, 600, 18, grad(g, 0, 391, 0, 409, '#26161000', '#39261627', '#fffef653', '#fffef000'))
  })
  return {
    front,
    spread,
    reverse,
    free() {
      for (const c of [front, spread, reverse]) release(c)
    },
  }
}
// 四、物理引擎。静止时整版直印；运动时积分局部切线，映射正背纹理至连续三角网。
function poly(g, p) {
  g.beginPath()
  g.moveTo(p[0].x, p[0].y)
  for (let i = 1; i < p.length; i++) g.lineTo(p[i].x, p[i].y)
  g.closePath()
}
// 向边外补约一像素，避免抗锯齿接缝。掠过侧刃时只跳过面积趋零的单个面片。
function triangle(g, im, P, Q, R, a, b, c, light, pad) {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    m = c[0] - a[0],
    n = c[1] - a[1],
    det = u * n - v * m
  if (!det) return
  const x = Q.x - P.x,
    y = Q.y - P.y,
    z = R.x - P.x,
    w = R.y - P.y
  if (abs(x * w - y * z) < 0.04) return
  const A = (n * x - v * z) / det,
    B = (n * y - v * w) / det,
    C = (u * z - m * x) / det,
    D = (u * w - m * y) / det
  const sx = max(0, min(a[0], b[0], c[0]) - 2),
    sy = max(0, min(a[1], b[1], c[1]) - 2),
    sw = min(W, max(a[0], b[0], c[0]) + 2) - sx,
    sh = min((W * im.height) / im.width, max(a[1], b[1], c[1]) + 2) - sy,
    d = im.width / W
  if (!(sw > 0 && sh > 0 && d > 0)) return
  const cx = (P.x + Q.x + R.x) / 3,
    cy = (P.y + Q.y + R.y) / 3
  g.save()
  g.beginPath()
  for (const p of [P, Q, R]) {
    const dx = p.x - cx,
      dy = p.y - cy,
      k = 1 + pad / max(0.1, hypot(dx, dy))
    g.lineTo(cx + dx * k, cy + dy * k)
  }
  g.closePath()
  g.clip()
  g.transform(A, B, C, D, P.x - A * a[0] - C * a[1], P.y - B * a[0] - D * a[1])
  g.drawImage(im, sx * d, sy * d, sw * d, sh * d, sx, sy, sw, sh)
  if (abs(light) > 0.003) {
    g.globalAlpha = abs(light)
    box(g, sx, sy, sw, sh, light < 0 ? '#1b1210' : '#fff4cd')
  }
  g.restore()
}
// 先在纸面坐标系求解一次。构图和纹理绘制复用同一批顶点，避免用平面估计弯曲外廓。
const N = 24,
  M = 6
function mesh(k, t, s, bias) {
  const down = k === 1,
    flip = k === 2,
    span = flip ? 600 : down ? 400 : 300,
    cross = flip ? 800 : down ? 600 : 400,
    phase = sin(t * PI),
    a = flip ? PI * t : PI * (1 - t),
    rows = []
  for (let j = 0; j <= M; j++) {
    const v = j / M,
      row = []
    let pos = flip ? 300 - 300 * cos(a) : span,
      z = flip ? 300 * sin(a) : 0
    for (let i = 0; i <= N; i++) {
      const u = i / N,
        q = (i - 0.5) / N
      const angle = clamp(
        a +
          phase *
            s.bend *
            ((q - 0.47) * 1.04 + 0.14 * sin(q * TAU) + (0.5 - v) * (0.47 + bias * 0.38) + bias * 0.25),
        0,
        PI,
      )
      if (i) {
        pos += (cos(angle) * span) / N
        z += ((sin(angle) * span) / N) * (flip ? -1 : 1)
      }
      const high = max(0, z),
        edge = v * cross,
        depth = high / (flip ? 4300 : 3100),
        side = edge + (edge - cross / 2) * depth + phase * (v - 0.5) * 5 * u
      const axis = pos + (pos - (flip ? 300 : span)) * depth + high * (down ? -0.11 : 0.045)
      const x = down ? side : axis,
        y = down ? axis : side - high * 0.075
      row.push({ x, y, z: high, u, v, c: cos(angle) })
    }
    rows.push(row)
  }
  return { rows, down, flip, span, cross, phase, a }
}
function camera(width, p, rows) {
  const f = smooth(clamp(p)),
    b = smooth(clamp(p - 1)),
    base = mix(mix(min(1.14, (width * 0.686) / 300), (width * 0.9) / W, f), (width * 0.932) / W, b),
    w = 300 + 300 * f,
    h = 400 + 400 * b,
    angle = mix(mix(-0.047, 0.016, f), -0.004, b),
    height = ceil(h * base + max(43, width * 0.077)),
    cx = width / 2,
    cy = height / 2 - 3
  // 保留原来的静态尺寸与视角。仅在透视抬升会使纸面越界时，按旋转后顶点的极值退让。
  let scale = base
  const C = cos(angle),
    S = sin(angle)
  if (rows)
    for (const row of rows)
      for (const o of row) {
        const x = o.x - w / 2,
          y = o.y - h / 2
        scale = min(scale, (cx - 6) / max(1, abs(x * C - y * S)), (cy - 6) / max(1, abs(x * S + y * C)))
      }
  return { w, h, cx, cy, height, C, S, scale }
}
function turnMesh(g, k, model, s, pl, scale, rot) {
  const { rows, down, flip, span, cross, phase, a } = model
  const imA = k === 0 ? pl.spread : pl.front,
    imB = k === 1 ? pl.spread : pl.reverse
  function uv(o, front) {
    const a = front ? (flip ? 0 : span) + o.u * span : (1 - o.u) * span,
      b = o.v * cross
    if (flip && !front && rot) return [W - a, H - b]
    return down ? [b, a] : [a, b]
  }
  const contour = [
    ...rows[0],
    ...rows.slice(1).map((r) => r[N]),
    ...rows[M].slice(0, -1).reverse(),
    ...rows
      .slice(1, -1)
      .reverse()
      .map((r) => r[0]),
  ]
  local(g, () => {
    g.translate(phase * 7, 6 + phase * 18)
    poly(g, contour)
    g.shadowBlur = (9 + phase * 29) * scale
    g.shadowColor = '#140d0b69'
    g.fillStyle = `rgba(35,21,12,${0.18 - 0.11 * phase})`
    g.fill()
  })
  if (!flip)
    local(g, () => {
      g.beginPath()
      g.rect(0, 0, down ? 600 : 300, 400)
      g.clip()
      const d = span * (0.065 + max(0, -cos(a)) * 0.94)
      const shade = down
        ? grad(g, 0, span - d, 0, span, '#29150900', '#26130716', '#21130660')
        : grad(g, span - d, 0, span, 0, '#29150900', '#26130716', '#21130660')
      g.globalAlpha = 0.32 + phase * 0.59
      box(g, 0, 0, 600, 400, shade)
    })
  const cells = []
  for (let j = 0; j < M; j++)
    for (let i = 0; i < N; i++) {
      const l = rows[j][i],
        r = rows[j][i + 1],
        b = rows[j + 1][i],
        c = rows[j + 1][i + 1]
      cells.push({ l, r, b, c, z: l.z + r.z + b.z + c.z })
    }
  cells.sort((a, b) => a.z - b.z)
  for (const { l, r, b, c } of cells) {
    const n = (r.c + c.c) / 2,
      front = n >= 0,
      im = front ? imA : imB
    const lit =
      phase *
        ((0.5 - abs(n)) * 0.13 -
          (1 - abs(n)) * 0.4 +
          exp(-((abs(n) - 0.63) ** 2) / 0.038) * s.shine +
          (front ? 0.02 : -0.04)) -
      0.16 * phase * exp(-l.u * 17)
    const p = uv(l, front),
      q = uv(r, front),
      h = uv(b, front),
      e = uv(c, front)
    triangle(g, im, l, r, c, p, q, e, lit, 1.12 / scale)
    triangle(g, im, l, c, b, p, e, h, lit, 1.12 / scale)
  }
  local(g, () => {
    poly(g, contour)
    g.lineWidth = 0.86
    g.strokeStyle = s.edge
    g.stroke()
    g.translate(-0.5, -0.6)
    g.strokeStyle = '#fff8dd70'
    g.stroke()
  })
}
function pile(g, w, h, count, s, scale) {
  for (let j = count; j > 0; j--) {
    local(g, () => {
      g.translate(j * 1.12, j * 1.94)
      g.rotate((j % 2 ? -0.004 : 0.003) * j)
      if (j === count) {
        g.shadowBlur = scale * 18
        g.shadowOffsetY = scale * 9
        g.shadowOffsetX = scale * 3
        g.shadowColor = '#23160e54'
      }
      box(g, 0, 0, w, h, s.edge)
      g.shadowColor = 'transparent'
      box(g, 0.55, 0.48, w - 1.1, h - 1.45, s.base)
      line(g, 1, h - 0.7, w, h - 0.7, '#361c0c59', 0.66)
      line(g, w - 1, 1, w - 1, h, '#36261c51', 0.63)
    })
  }
}
function stage(c, wrap, hot, width, p, rot, s, pl, bias) {
  const g = c.getContext('2d'),
    ratio = c.width / width,
    k = min(2, floor(p)),
    rest = Number.isInteger(p),
    model = rest ? null : mesh(k, p - k, s, bias)
  const { w, h, cx, cy, height, C, S, scale } = camera(width, p, model?.rows),
    px = ratio * scale
  wrap.style.height = height + 'px'
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.clearRect(0, 0, c.width, c.height)
  // 图板与角标用同一投影。像素倍率只进画布变换一次，绝不叠加到下一帧。
  g.setTransform(px * C, px * S, -px * S, px * C, cx * ratio, cy * ratio)
  g.translate(-w / 2, -h / 2)
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = rest ? 'high' : 'low'
  if (rest) {
    const count = p === 0 ? 5 : p === 1 ? 3 : 1
    pile(g, w, h, count, s, px)
    if (rot && p === 3) {
      g.translate(W, H)
      g.rotate(PI)
    }
    const im = p === 0 || p === 3 ? pl.reverse : p === 1 ? pl.spread : pl.front
    const d = im.width / W
    g.drawImage(im, 0, 0, w * d, h * d, 0, 0, w, h)
    // 纸角翘起、墨层的掠光与书脊压暗。
    if (p < 2) {
      const x = p === 0 ? 0 : w,
        y = p === 0 ? h : 0
      local(g, () => {
        g.translate(x, y)
        g.scale(x ? -1 : 1, y ? -1 : 1)
        const fill = grad(g, 0, 0, 42, 42, '#fffce3ae', '#f8ebc628', '#361d0916', '#21120700')
        box(g, 0, 0, 52, 52, fill)
        g.beginPath()
        g.moveTo(0, 0)
        g.lineTo(24, 0)
        g.quadraticCurveTo(5, 6, 0, 24)
        g.closePath()
        g.fillStyle = s.edge
        g.shadowColor = '#25180d80'
        g.shadowBlur = 4 * px
        g.fill()
        g.shadowBlur = 0
        g.fillStyle = grad(g, 0, 0, 12, 12, s.edge, s.base, '#ffefd8')
        g.fill()
      })
    }
    if (s.key === 'gold')
      box(g, 0, 0, w, h, grad(g, 0, h * 0.9, w, 0, '#f8dc8600', '#f8dc8602', '#f8dc8613', '#f8dc8600'))
    const u = (p === 0 || p === 3 ? -1 : 1) * w * 0.5 * scale,
      v = (p === 1 ? -1 : 1) * h * 0.5 * scale
    hot.style.left = clamp(cx + u * C - v * S, 23, width - 23) + 'px'
    hot.style.top = clamp(cy + v * C + u * S, 23, height - 23) + 'px'
    wrap.dataset.drawn = '1'
  } else {
    if (k < 2) {
      const sw = k === 0 ? 300 : 600
      pile(g, sw, 400, k === 0 ? 3 : 1, s, px)
      const im = k === 0 ? pl.spread : pl.front,
        d = im.width / W
      g.drawImage(im, 0, 0, sw * d, 400 * d, 0, 0, sw, 400)
    }
    turnMesh(g, k, model, s, pl, px, rot)
  }
}
// 五、宿主接口。所有可变资源按实例保存；只共享微纹理和不可变配置。
const style = `:host{display:block;min-width:0;max-width:100%;contain:layout style}*{box-sizing:border-box} [hidden]{display:none!important}.prop{width:100%;max-width:680px;margin:auto;--ink:#372e24;--dim:#756653;--line:#5a402733;--spot:#963d27;--btn:#fffcf4a6;--paper:#fcf8ed;color:var(--ink);font:14px/1.6 system-ui,sans-serif;overflow-wrap:anywhere;isolation:isolate}.prop.dark,.prop.quiet{--ink:#eee4d0;--dim:#c4bcae;--line:#f9ebce36;--spot:#e7b57f;--btn:#252729df;--paper:#26282b;color-scheme:dark}.quiet{background:#212326;border-radius:9px;padding:8px}.wrap{position:relative;overflow:hidden;touch-action:pan-y;width:100%;height:80px}.sheet{position:absolute;inset:0 auto auto 0;display:block;width:100%;touch-action:pan-y;cursor:pointer;-webkit-tap-highlight-color:transparent}.hot{position:absolute;transform:translate(-50%,-50%);width:46px;height:46px;padding:0;border:0;background:transparent;touch-action:none;cursor:grab;display:grid;place-items:center;user-select:none;-webkit-user-select:none}.wrap:not([data-drawn]) .hot{visibility:hidden}.hot span{display:grid;place-items:center;width:30px;height:30px;border:1px solid #fff8e696;border-radius:50%;background:#793621;color:#fffbeb;box-shadow:0 2px 6px #32190746,0 0 0 4px #f9ecce5c;font:19px/1 Georgia,serif}.hot:active{cursor:grabbing}.busy .hot{opacity:0}.hint{display:flex;gap:10px;justify-content:center;align-items:center;color:var(--dim);font-size:12px;text-align:center;letter-spacing:.045em;min-height:25px}.hint:before,.hint:after{content:'';height:1px;width:8%;background:var(--line)}.actions,.pages{display:flex;align-items:center;flex-wrap:wrap;gap:6px;justify-content:center;margin:9px 0}.actions button,.pages button{appearance:none;min-height:38px;padding:7px 13px;font:inherit;font-size:13px;line-height:1.4;color:var(--ink);background:var(--btn);border:1px solid var(--line);border-radius:5px;cursor:pointer;touch-action:manipulation}.actions .lead{background:var(--ink);color:var(--paper);border-color:transparent;letter-spacing:.08em}.actions button:hover,.pages button:hover{border-color:var(--spot)}button:focus-visible,.sheet:focus-visible,article:focus-visible{outline:2px solid var(--spot);outline-offset:-3px}button:disabled{opacity:.38;cursor:default}.pages{color:var(--dim);font:13px/1.5 ui-monospace,monospace;gap:14px}.pages button{padding:6px 12px}.stream .actions button:not(.lead),.stream .pages button{background:transparent;border-color:transparent}.stream .hint{letter-spacing:0}.stream .actions,.stream .pages{margin:4px 0}.sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}.copy{padding:clamp(12px,4%,28px);border-block:1px solid var(--line);font-family:${song};font-size:17px;line-height:1.95;user-select:text;touch-action:pan-y}.copy header{display:flex;align-items:baseline;justify-content:space-between;gap:9px;flex-wrap:wrap;border-bottom:3px double var(--line);padding-bottom:8px}.copy strong{font-size:1.18em}.copy time{font-size:.84em;color:var(--dim)}.copy h2{font-size:1.42em;line-height:1.4;margin:.8em 0}.copy p{white-space:pre-wrap;margin:.8em 0}.copy>*:last-child{margin-bottom:0}@media(max-width:420px){.actions button{padding:7px 10px}}`
function normal(v = {}) {
  const read = !!v.read
  const step = clamp(Math.trunc(Number(v.step ?? (read ? 2 : 0)) || 0), 0, 3)
  return {
    step,
    page: max(0, Math.trunc(Number(v.page) || 0)),
    read: read || step >= 2,
    rotated: step === 3 && !!v.rotated,
  }
}
const verbs = ['向右展开', '向下展开', '翻至背面', '翻回正面'],
  hints = ['拉住左下纸角，向右展开', '拉住右上纸角，向下展开', '正面 · 向左拉角翻面', '背面 · 向右拉角翻回'],
  arrows = ['→', '↓', '←', '→']
export function preparePlates({ skin }) {
  const tile = grain(skinOf(skin))
  return { tile, key: tiles.keys().next().value }
}
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  if (initialProps.prepared) {
    const { key, tile } = initialProps.prepared
    tiles.set(key, tile)
  }
  const host = document.createElement('div')
  host.style.cssText = 'display:block;width:100%;min-width:0'
  root.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = `<style>${style}</style><section class="prop" role="region" aria-label="互动报纸"><div class="scene"><div class="wrap"><button type="button" class="hot" aria-describedby="tip"><span aria-hidden="true"></span></button></div><div class="hint" id="tip" role="status" aria-live="polite"></div><div class="pages"><button type="button" data-act="prev">上一版</button><span aria-live="polite"></span><button type="button" data-act="next">下一版</button></div></div><div class="actions"><button type="button" data-act="lead" class="lead"></button><button type="button" data-act="rotate">旋转 180°</button><button type="button" data-act="fold">复折</button><button type="button" data-act="copy">读文字</button></div><article class="sr" aria-label="报纸全文"></article></section>`
  const $ = (q) => shadow.querySelector(q),
    prop = $('.prop'),
    wrap = $('.wrap'),
    hot = $('.hot'),
    tip = $('#tip'),
    article = $('article'),
    cmd = (k) => $(`[data-act="${k}"]`)
  const mq = matchMedia('(prefers-reduced-motion: reduce)'),
    off = []
  function listen(el, k, fn, options) {
    el.addEventListener(k, fn, options)
    off.push(() => el.removeEventListener(k, fn, options))
  }
  let props = { fields: [], mode: 'book' },
    fields,
    skin,
    state = normal(),
    c = null,
    pl = null,
    layout = null,
    tex = {},
    sources = {},
    width = 0,
    dead = false,
    visible = false,
    dirty = true,
    copy = false,
    seq = 0,
    raf = 0,
    drag = null,
    anim = null,
    pos = 0,
    bias = 0,
    remap = null,
    io,
    ro
  const reduce = () => !!props.reducedMotion || mq.matches,
    plain = () => !!props.plain || copy
  function removeCanvas() {
    pl?.free()
    pl = null
    if (c) {
      release(c)
      c.remove()
      c = null
    }
    delete wrap.dataset.drawn
    layout = null
    width = 0
    dirty = true
  }
  function articleText() {
    article.replaceChildren()
    const [n, d, t, b] = fields
    function add(target, k, v) {
      if (!v) return
      const el = document.createElement(k)
      el.textContent = v
      target.append(el)
    }
    if (n || d) {
      const header = document.createElement('header')
      add(header, 'strong', n)
      add(header, 'time', d)
      article.append(header)
    }
    add(article, 'h2', t)
    for (const v of b.split(/\n+/)) add(article, 'p', v)
  }
  function ui() {
    const text = plain(),
      i = state.step,
      total = layout?.pages.length || 1
    $('.scene').hidden = text
    article.className = text ? 'copy' : 'sr'
    article.tabIndex = text ? 0 : -1
    $('.actions').hidden = !!props.plain
    cmd('copy').textContent = copy ? '回到报纸' : '读文字'
    cmd('copy').setAttribute('aria-pressed', String(text))
    cmd('lead').hidden = text
    cmd('lead').textContent = i === 0 && state.read ? '重开报纸' : verbs[i]
    cmd('fold').hidden = text || i === 0
    cmd('rotate').hidden = text || i !== 3
    cmd('rotate').setAttribute('aria-pressed', String(state.rotated))
    hot.setAttribute('aria-label', verbs[i])
    hot.querySelector('span').textContent = arrows[i]
    hot.hidden = reduce()
    tip.textContent = (state.read && i === 0 ? '已读 · ' : '') + (reduce() ? '点击' + verbs[i] : hints[i])
    $('.pages').hidden = i !== 2 || total < 2
    $('.pages span').textContent = `${state.page + 1} / ${total}`
    cmd('prev').disabled = state.page === 0
    cmd('next').disabled = state.page >= total - 1
    if (c)
      c.setAttribute('aria-label', `${fields[0] || '报纸'}，${verbs[i]}，第 ${state.page + 1} 版，共 ${total} 版`)
    prop.dataset.phase = text
      ? 'plain'
      : anim || drag
        ? 'moving'
        : i >= 2
          ? 'open'
          : state.read
            ? 'reopen'
            : 'initial'
  }
  function draw() {
    if (c && pl) stage(c, wrap, hot, width, pos, state.rotated, skin, pl, bias)
  }
  // 新图板全部制好再交换。位图预留全展开高度，动画只改变可视区域，不逐帧重置画布。
  function rebuild(reflowAll = true) {
    if (dead || plain() || !visible) return
    const w = wrap.getBoundingClientRect().width
    if (!(w >= 1)) {
      dirty = true
      return
    }
    if (!c) {
      c = document.createElement('canvas')
      c.className = 'sheet'
      c.setAttribute('role', 'button')
      c.setAttribute('aria-describedby', 'tip')
      c.setAttribute('aria-keyshortcuts', 'Enter Space ArrowLeft ArrowRight ArrowDown ArrowUp Escape')
      c.tabIndex = 0
      wrap.prepend(c)
    }
    const resized = abs(w - width) > 0.25 || !width
    if (resized && layout && remap == null) remap = layout.pages[state.page]?.offset
    const nextLayout =
      reflowAll || resized || !layout ? compose(c.getContext('2d'), fields, skin, w * 0.932) : layout
    let page = min(state.page, nextLayout.pages.length - 1)
    if (remap != null) {
      page = 0
      nextLayout.pages.forEach((v, i) => {
        if (v.offset <= remap) page = i
      })
    }
    const fresh = plates(fields, skin, tex, nextLayout, page, w > 530 ? 2.5 : 2),
      old = pl
    if (resized) {
      const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5)
      width = w
      c.width = max(1, round(w * dpr))
      c.height = ceil(((w * 1.34 + 62) * c.width) / w)
      c.style.height = (c.height * w) / c.width + 'px'
    }
    layout = nextLayout
    remap = null
    state.page = page
    pl = fresh
    draw()
    dirty = false
    old?.free()
    ui()
  }
  // 首帧不等待解码；只接纳当前批次的图像。换图重印不改变滑动进度。
  function loadImages() {
    const gen = ++seq
    const entries = ['paper', 'face', 'emblem'].map((k) => [k, props.textures?.[k] || null])
    const pending = []
    for (const [k, v] of entries) {
      if (v === sources[k] && tex[k]) continue
      sources[k] = v
      tex[k] = null
      if (v) pending.push(texture(v).then((im) => [k, im]))
    }
    if (pending.length)
      Promise.all(pending).then((a) => {
        if (dead || gen !== seq || plain()) return
        for (const [k, im] of a) tex[k] = im
        if (visible) rebuild(false)
        else dirty = true
      })
  }
  function start() {
    if (dead || !visible || plain()) return
    if (dirty || !pl) {
      loadImages()
      rebuild()
    } else if (abs(wrap.getBoundingClientRect().width - width) > 0.25) rebuild()
    else draw()
  }
  function busy(v) {
    prop.classList.toggle('busy', v)
    prop.setAttribute('aria-busy', String(v))
    if (v) prop.dataset.phase = 'moving'
  }
  function halt() {
    if (raf) frames.cancelAnimationFrame(raf)
    raf = 0
    anim = null
    const d = drag
    drag = null
    if (d && hot.hasPointerCapture(d.id)) hot.releasePointerCapture(d.id)
    pos = state.step
    bias = 0
    busy(false)
  }
  function commit(next) {
    const before = state
    state = normal(next)
    pos = state.step
    bias = 0
    anim = null
    busy(false)
    if (before.page !== state.page) rebuild(false)
    else {
      draw()
      ui()
    }
    if (Object.keys(state).some((k) => state[k] !== before[k])) props.onStateChange?.({ ...state })
  }
  // 欠阻尼趋近目标。限于当前折段，避免冲过端点时短暂进入下一折。只在停止时提交。
  function settle(target, velocity = 0) {
    target = clamp(target, 0, 3)
    const next = {
      ...state,
      step: target,
      rotated: target === 3 && state.rotated,
      read: state.read || target >= 2,
    }
    if (reduce() || !visible || abs(pos - target) < 0.0008) {
      commit(next)
      return
    }
    busy(true)
    anim = { next }
    const low = floor(min(target, pos)),
      high = ceil(max(target, pos))
    let prev = performance.now(),
      v = clamp(velocity, -3.4, 3.4),
      elapsed = 0
    function tick(now) {
      raf = 0
      if (dead || !anim) return
      const dt = clamp((now - prev) / 1000, 0.004, 0.032)
      prev = now
      elapsed += dt
      const sub = dt / 3
      for (let n = 0; n < 3; n++) {
        v += ((target - pos) * 195 - v * 25) * sub
        pos = clamp(pos + v * sub, low, high)
      }
      bias *= exp(-dt * 6)
      if (pos === target || (abs(target - pos) < 0.0014 && abs(v) < 0.045) || elapsed > 0.79) {
        commit(next)
        return
      }
      draw()
      raf = frames.requestAnimationFrame(tick)
    }
    raf = frames.requestAnimationFrame(tick)
  }
  function go(n) {
    if (!pl || plain() || anim || drag) return
    settle(n)
  }
  function advance() {
    go(state.step === 3 ? 2 : state.step + 1)
  }
  function page(by) {
    if (state.step !== 2 || !layout || anim || drag) return
    const page = clamp(state.page + by, 0, layout.pages.length - 1)
    if (page !== state.page) commit({ ...state, page })
  }
  function reset() {
    halt()
    commit({ ...state, step: 0, rotated: false })
  }
  function toggle() {
    if (props.plain) return
    halt()
    copy = !copy
    if (copy) {
      ++seq
      removeCanvas()
    }
    ui()
    if (!copy) {
      start()
      cmd('copy').focus({ preventScroll: true })
    } else article.focus({ preventScroll: true })
  }
  function act(k) {
    if (k === 'copy') {
      toggle()
      return
    }
    if (anim || drag || plain()) return
    switch (k) {
      case 'lead':
        advance()
        break
      case 'fold':
        go(state.step === 3 ? 2 : state.step - 1)
        break
      case 'rotate':
        commit({ ...state, rotated: !state.rotated })
        break
      case 'prev':
        page(-1)
        break
      case 'next':
        page(1)
        break
    }
  }
  listen(prop, 'click', (e) => {
    const btn = e.target.closest('button')
    if (btn === hot) {
      if (e.detail === 0) advance()
      return
    }
    if (btn) act(btn.dataset.act)
    else if (e.target === c) advance()
  })
  listen(prop, 'keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || props.plain) return
    const k = e.key
    if (k === 'Escape') {
      if (copy) toggle()
      else reset()
      return
    }
    if (copy || anim || drag || !layout) return
    if ((k === ' ' || k === 'Enter') && e.target === c) {
      if (!e.repeat) advance()
    } else if (k === 'ArrowLeft' || k === 'ArrowUp') {
      if (state.step === 2 && state.page > 0 && k === 'ArrowLeft') page(-1)
      else go(max(0, state.step - 1))
    } else if (k === 'ArrowRight' || k === 'ArrowDown') {
      if (k === 'ArrowRight' && state.step === 2 && state.page + 1 < layout.pages.length) page(1)
      else advance()
    } else return
    if (e.target === c || e.target === hot) e.preventDefault()
  })
  // 只有这枚角标接管指针；报面与其他区域允许页面纵向滚动。
  listen(hot, 'pointerdown', (e) => {
    if (reduce() || anim || drag || !pl || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    hot.setPointerCapture(e.pointerId)
    hot.focus({ preventScroll: true })
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      progress: 0,
      peak: 0,
      v: 0,
      dir: state.step === 3 ? -1 : 1,
    }
    busy(true)
  })
  function track(e) {
    const d = drag
    if (!d || d.id !== e.pointerId) return
    const x = e.clientX - d.x,
      y = e.clientY - d.y,
      i = state.step,
      delta = i === 1 ? y : i === 2 ? -x : x,
      q = clamp(delta / max(108, width * (i === 1 ? 0.66 : 0.59))),
      now = performance.now()
    d.peak = max(d.peak, hypot(x, y))
    if (now - d.t > 5) {
      d.v = mix(d.v, ((q - d.progress) * 1000) / (now - d.t), 0.62)
      d.t = now
    }
    d.progress = q
    pos = i + q * d.dir
    bias = clamp(((i === 1 ? x : y) / width) * 3, -1, 1)
    if (!raf)
      raf = frames.requestAnimationFrame(() => {
        raf = 0
        draw()
      })
  }
  listen(hot, 'pointermove', track)
  function end(e, cancel) {
    const d = drag
    if (!d || d.id !== e.pointerId) return
    if (!cancel) track(e)
    drag = null
    if (raf) frames.cancelAnimationFrame(raf)
    raf = 0
    if (hot.hasPointerCapture(e.pointerId)) hot.releasePointerCapture(e.pointerId)
    const yes = !cancel && (d.peak < 7 || d.progress > 0.42 || (d.progress > 0.09 && d.v > 0.88))
    settle(state.step + (yes ? d.dir : 0), cancel ? 0 : d.v * d.dir)
  }
  listen(hot, 'pointerup', (e) => end(e, false))
  listen(hot, 'pointercancel', (e) => end(e, true))
  listen(hot, 'lostpointercapture', (e) => end(e, true))
  function motion() {
    if (reduce() && anim) {
      const next = anim.next
      halt()
      commit(next)
    } else if (reduce() && drag) {
      halt()
      draw()
    }
    ui()
  }
  if (mq.addEventListener) listen(mq, 'change', motion)
  else {
    mq.addListener(motion)
    off.push(() => mq.removeListener(motion))
  }
  function update(next = {}) {
    if (dead) return
    halt()
    ++seq
    const old = fields
    props = { ...props, ...next }
    fields = Array.from({ length: 4 }, (_, i) =>
      String(props.fields?.[i] ?? '')
        .replace(/\r\n?/g, '\n')
        .trim(),
    )
    skin = skinOf(props.skin || {})
    const changed = old && fields.some((v, i) => v !== old[i])
    if (Object.prototype.hasOwnProperty.call(next, 'state')) {
      state = normal(next.state || {})
      remap = null
    } else if (changed) {
      state = normal()
      remap = null
    }
    if (changed || 'state' in next) layout = null
    if ('plain' in next) copy = false
    pos = state.step
    prop.className =
      'prop ' +
      (['book', 'quiet', 'stream'].includes(props.mode) ? props.mode : 'book') +
      (props.dark ? ' dark' : '')
    articleText()
    dirty = true
    ui()
    if (plain()) {
      removeCanvas()
      tex = {}
      sources = {}
    } else start()
  }
  function dispose() {
    if (dead) return
    dead = true
    ++seq
    halt()
    io?.disconnect()
    ro?.disconnect()
    off.splice(0).forEach((f) => f())
    removeCanvas()
    tex = {}
    sources = {}
    props = {}
    fields = []
    article.replaceChildren()
    host.remove()
  }
  update(initialProps)
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(() => {
      if (!visible || plain() || dead) return
      const w = wrap.getBoundingClientRect().width
      if (w >= 1 && (dirty || abs(w - width) > 0.25)) start()
    })
    ro.observe(wrap)
  } else listen(window, 'resize', start)
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(
      (es) => {
        if (dead) return
        visible = es[es.length - 1].isIntersecting
        if (visible) start()
        else {
          halt()
          ui()
        }
      },
      { rootMargin: '96px' },
    )
    io.observe(host)
  } else {
    visible = true
    start()
  }
  if (document.fonts?.addEventListener)
    listen(document.fonts, 'loadingdone', () => {
      if (visible && !plain()) rebuild()
      else dirty = true
    })
  return { update, dispose }
}
