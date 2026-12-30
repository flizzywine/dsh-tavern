// 纸上剧场统一表面皮肤、纸纹合成、矢量徽章与排版工具。
// 所有互动卡片共享同一套全局噪点缓冲与皮肤解析规则，支持 LLM 行内换皮与自定义贴图覆盖。

const { PI, sin, cos, abs, min, max, round, floor, sqrt, hypot } = Math
export const TAU = PI * 2
export const clamp = (v, lo = 0, hi = 1) => max(lo, min(hi, v))
export const lerp = (a, b, t) => a + (b - a) * t
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function seededRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function isReducedMotion() {
  try {
    return document.documentElement.dataset.dshMotion === 'reduced' ||
      (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  } catch {
    return false
  }
}

export function get2dContext(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d')
}

export function makeCanvas(w, h, d = 1) {
  const c = document.createElement('canvas')
  c.width = max(1, round(w * d))
  c.height = max(1, round(h * d))
  c.w = w
  c.h = h
  c.d = d
  return c
}

export function roundedPath(x, y, w, h, r) {
  const p = new Path2D()
  p.moveTo(x + r, y)
  p.arcTo(x + w, y, x + w, y + h, r)
  p.arcTo(x + w, y + h, x, y + h, r)
  p.arcTo(x, y + h, x, y, r)
  p.arcTo(x, y, x + w, y, r)
  p.closePath()
  return p
}

export function deckledPath(x, y, w, h, seed = 1837, amp = 1.0) {
  const rand = seededRng(seed)
  const p = new Path2D()
  p.moveTo(x, y)
  const step = 4
  for (let i = step; i <= w; i += step) p.lineTo(x + i, y + (rand() - 0.5) * amp + 0.35 * sin(i / 7))
  for (let i = step; i <= h; i += step) p.lineTo(x + w + (rand() - 0.5) * amp + 0.35 * cos(i / 9), y + i)
  for (let i = step; i <= w; i += step) p.lineTo(x + w - i, y + h + (rand() - 0.5) * amp + 0.35 * sin(i / 6))
  for (let i = step; i <= h; i += step) p.lineTo(x + (rand() - 0.5) * amp + 0.35 * cos(i / 8), y + h - i)
  p.closePath()
  return p
}

// 5 套内置材质皮肤：纸基色、墨色、主色、火漆/印章色、封条色、装帧封面色与纹理类型。
const BASE_SKINS = {
  'vintage-cream': {
    label: '旧棉纸',
    textureKind: 'cotton',
    paper: '#f6ebd0',
    paper2: '#ead8b2',
    paperEdge: '#bfa06e',
    ink: '#173b3e',
    inkDeep: '#0d292d',
    muted: '#5e6f67',
    accent: '#215f63',
    accentSoft: '#4c7e7c',
    foil: '#b98b44',
    foilLight: '#f3d88e',
    seal: '#9c2d23',
    sealDark: '#5b130f',
    rule: '#8e734c',
    tapeBg: '#1c2424',
    tapeBack: '#3c342b',
    tapeInk: '#dfc48b',
    coverBg: '#133731',
    coverBg2: '#235147',
    coverFoil: '#e5c176',
    sleeveBg: '#172e31',
    grainAlpha: 0.24,
    edgeWear: 0.28,
    lined: true
  },
  'kraft-archive': {
    label: '牛皮档案',
    textureKind: 'kraft',
    paper: '#dcc197',
    paper2: '#c5a273',
    paperEdge: '#8b683b',
    ink: '#2d2319',
    inkDeep: '#1b140d',
    muted: '#66503a',
    accent: '#5c4128',
    accentSoft: '#8a6845',
    foil: '#7f5b31',
    foilLight: '#b9935f',
    seal: '#8c2d22',
    sealDark: '#4f1711',
    rule: '#765633',
    tapeBg: '#2b241d',
    tapeBack: '#4f4030',
    tapeInk: '#d7bf95',
    coverBg: '#463222',
    coverBg2: '#5f4630',
    coverFoil: '#d6b681',
    sleeveBg: '#3a2b1e',
    grainAlpha: 0.34,
    edgeWear: 0.42,
    lined: true
  },
  'midnight-foil': {
    label: '暗夜烫金',
    textureKind: 'foil',
    paper: '#1b2431',
    paper2: '#131a24',
    paperEdge: '#3e4c63',
    ink: '#ece0c4',
    inkDeep: '#f9f1de',
    muted: '#9ea8b8',
    accent: '#d9b56c',
    accentSoft: '#8c7d5f',
    foil: '#c99f4f',
    foilLight: '#f8e0a1',
    seal: '#8e2330',
    sealDark: '#480d16',
    rule: '#6e5c3e',
    tapeBg: '#0c1016',
    tapeBack: '#1f2633',
    tapeInk: '#ecd08b',
    coverBg: '#0e141f',
    coverBg2: '#1d2738',
    coverFoil: '#ecc979',
    sleeveBg: '#0d131d',
    grainAlpha: 0.22,
    edgeWear: 0.24,
    lined: true
  },
  'modern-card': {
    label: '现代白卡',
    textureKind: 'smooth',
    paper: '#fafaf7',
    paper2: '#efefe9',
    paperEdge: '#c8c8bf',
    ink: '#1f2428',
    inkDeep: '#101417',
    muted: '#666d73',
    accent: '#2c5364',
    accentSoft: '#6a8490',
    foil: '#59656f',
    foilLight: '#8e99a3',
    seal: '#a33329',
    sealDark: '#631d16',
    rule: '#aeb3b7',
    tapeBg: '#23282d',
    tapeBack: '#464d54',
    tapeInk: '#f0f0ea',
    coverBg: '#263238',
    coverBg2: '#37474f',
    coverFoil: '#dce4e8',
    sleeveBg: '#232a2e',
    grainAlpha: 0.08,
    edgeWear: 0.1,
    lined: false
  },
  'antique-vellum': {
    label: '羊皮古卷',
    textureKind: 'vellum',
    paper: '#ecd7ac',
    paper2: '#d5b680',
    paperEdge: '#9b733e',
    ink: '#2d2116',
    inkDeep: '#19120b',
    muted: '#6b5336',
    accent: '#2f4e4d',
    accentSoft: '#59746f',
    foil: '#9d7036',
    foilLight: '#e9c882',
    seal: '#982d21',
    sealDark: '#52150f',
    rule: '#85643a',
    tapeBg: '#2c2219',
    tapeBack: '#4d3b2b',
    tapeInk: '#e0c185',
    coverBg: '#3e2d1d',
    coverBg2: '#5a432b',
    coverFoil: '#e2bd72',
    sleeveBg: '#2e2217',
    grainAlpha: 0.32,
    edgeWear: 0.45,
    lined: true
  }
}

const ACCENT_HEX = {
  红: '#9c2d23', 绯红: '#9c2d23', 朱红: '#b53c2a', 暗红: '#7f2121', 赭红: '#993d28',
  蓝: '#204d6c', 深蓝: '#16354d', 靛青: '#21415c', 青: '#1f5e5b', 墨绿: '#1e4a3d',
  绿: '#2d5a42', 金: '#b5883c', 琥珀: '#b8762c', 紫: '#5b3a66', 黑: '#222629',
  灰: '#575e63', 褐: '#6e472b', 棕: '#744b2b'
}

const DEFAULT_LABELS = {
  letter: { header: '私人信笺', sub: 'SEALED LETTER', stamp: '缄', tape: '' },
  ticket: { header: '通行票据', sub: 'PASSAGE TICKET', stamp: '验讫', tape: '' },
  telegram: { header: '电报局', sub: 'TELEGRAPH OFFICE', stamp: '递 讫', tape: '机 密' },
  map: { header: '折叠舆图', sub: 'SURVEYED CHART', stamp: '阅讫', tape: '' },
  diary: { header: '私人手记', sub: 'FIELD NOTES', stamp: '', tape: '' },
  polaroid: { header: 'INSTANT FILM', sub: 'SILVER EDITION', stamp: '', tape: '' },
  postcard: { header: '邮政明信片', sub: 'POST CARD', stamp: '寄讫', tape: '' }
}

const DEFAULT_EMBLEMS = {
  letter: 'tern',
  ticket: 'anchor',
  telegram: 'star',
  map: 'compass',
  diary: 'compass',
  polaroid: 'star',
  postcard: 'tern'
}

export function resolveAccentColor(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s
  for (const [k, v] of Object.entries(ACCENT_HEX)) {
    if (s.includes(k)) return v
  }
  return ''
}

export function resolveSkin(item, props = {}, dark = false) {
  const template = item?.template || 'letter'
  const requested = props.skin || item?.skin || 'vintage-cream'
  const base = BASE_SKINS[requested] || BASE_SKINS['vintage-cream']
  const customAccent = resolveAccentColor(props.accent)
  const labels = {
    ...(DEFAULT_LABELS[template] || DEFAULT_LABELS.letter),
    ...(item?.labels || {})
  }
  const skin = {
    key: Object.hasOwn(BASE_SKINS, requested) ? requested : 'vintage-cream',
    ...base,
    dark: Boolean(dark),
    header: props.header || labels.header,
    sub: props.sub || labels.sub,
    stamp: props.stamp || labels.stamp,
    tape: props.tape || labels.tape,
    emblem: props.emblem || item?.emblem || DEFAULT_EMBLEMS[template] || 'star'
  }
  if (customAccent) {
    skin.seal = customAccent
    skin.accent = customAccent
  }
  // 深色阅读模式下，若未显式选定暗夜皮肤，略微柔和明亮纸面的眩光（仍保持实体道具纸感）。
  skin.isDarkSurface = skin.key === 'midnight-foil'
  skin.frameShadow = dark ? 'rgba(0,0,0,0.52)' : 'rgba(42,24,10,0.28)'
  return skin
}

// 全局共享噪点纹理缓冲，只生成一次
let sharedGrain = null
export function getGrainCanvas() {
  if (sharedGrain) return sharedGrain
  const size = 256
  const c = makeCanvas(size, size, 1)
  const ctx = get2dContext(c)
  const im = ctx.createImageData(size, size)
  const data = im.data
  const rand = seededRng(20261230)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const fine = (rand() + rand() - 1)
      const wire = sin(y * 1.15) * 0.14 + cos(x * 0.22) * 0.08
      const v = fine + wire
      if (v >= 0) {
        data[i] = 255
        data[i + 1] = 248
        data[i + 2] = 224
        data[i + 3] = min(255, round(v * 70))
      } else {
        data[i] = 52
        data[i + 1] = 34
        data[i + 2] = 16
        data[i + 3] = min(255, round(-v * 68))
      }
    }
  }
  ctx.putImageData(im, 0, 0)
  // 叠入少量长短纸纤维
  ctx.lineCap = 'round'
  for (let k = 0; k < 420; k++) {
    const x = rand() * size
    const y = rand() * size
    const a = rand() * TAU
    const len = 1 + rand() * rand() * 7
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + cos(a) * len, y + sin(a) * len)
    ctx.lineWidth = 0.45 + rand() * 0.45
    ctx.strokeStyle = k % 3 ? 'rgba(92,60,28,0.09)' : 'rgba(255,252,238,0.16)'
    ctx.stroke()
  }
  sharedGrain = c
  return c
}

// 图片缓存与异步加载
const imageCache = new Map()
export function loadTextureImage(src) {
  if (!src) return Promise.resolve(null)
  const hit = imageCache.get(src)
  if (hit) return hit
  const promise = new Promise(resolve => {
    const img = new Image()
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => {
      imageCache.delete(src)
      resolve(null)
    }
    img.src = src
  })
  imageCache.set(src, promise)
  return promise
}

export function drawCoverImage(ctx, img, x, y, w, h, focus = [0.5, 0.5]) {
  const iw = img.naturalWidth || img.width || 1
  const ih = img.naturalHeight || img.height || 1
  const scale = max(w / iw, h / ih)
  const sw = iw * scale
  const sh = ih * scale
  const fx = clamp(focus?.[0] ?? 0.5)
  const fy = clamp(focus?.[1] ?? 0.5)
  const dx = x + (w - sw) * fx
  const dy = y + (h - sh) * fy
  ctx.drawImage(img, dx, dy, sw, sh)
}

// 统一表面底板渲染：支持自定义贴图覆盖 + 5 种程序化材质肌理
export function paintStock(ctx, w, h, skin, texImg = null, opts = {}) {
  const { tintAlpha = 0.24, lined = false, seed = 417, cornerWear = true } = opts
  const grad = ctx.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, skin.paper)
  grad.addColorStop(0.55, skin.paper)
  grad.addColorStop(1, skin.paper2)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  if (texImg) {
    ctx.save()
    ctx.globalAlpha = opts.texAlpha ?? 0.88
    drawCoverImage(ctx, texImg, 0, 0, w, h, opts.focus)
    ctx.restore()
    if (tintAlpha > 0) {
      ctx.save()
      ctx.globalAlpha = tintAlpha
      ctx.fillStyle = skin.paper
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    }
  }

  // 叠加全局共享纤维噪点
  const grain = getGrainCanvas()
  const pat = ctx.createPattern(grain, 'repeat')
  if (pat) {
    ctx.save()
    ctx.globalAlpha = skin.grainAlpha
    ctx.fillStyle = pat
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }

  // 材质特征线纹
  if (skin.textureKind === 'cotton' || skin.textureKind === 'vellum' || lined) {
    ctx.save()
    ctx.strokeStyle = skin.isDarkSurface ? 'rgba(235,205,135,0.06)' : 'rgba(130,92,42,0.07)'
    ctx.lineWidth = 0.7
    const step = skin.textureKind === 'vellum' ? 28 : 42
    for (let x = step; x < w; x += step) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x + 0.5, h)
      ctx.stroke()
    }
    ctx.restore()
  }

  if (skin.textureKind === 'kraft') {
    const rand = seededRng(seed)
    ctx.save()
    for (let i = 0; i < min(260, round(w * h / 900)); i++) {
      const x = rand() * w
      const y = rand() * h
      ctx.fillStyle = i % 3 ? 'rgba(65,38,14,0.12)' : 'rgba(255,244,218,0.12)'
      ctx.fillRect(x, y, 1 + rand() * 3.5, 0.7 + rand() * 1.1)
    }
    ctx.restore()
  }

  if (cornerWear && skin.edgeWear > 0) {
    ctx.save()
    const edgeGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, min(w, h) * 0.34, w * 0.5, h * 0.5, hypot(w, h) * 0.56)
    edgeGrad.addColorStop(0, 'rgba(0,0,0,0)')
    edgeGrad.addColorStop(1, skin.isDarkSurface ? `rgba(0,0,0,${skin.edgeWear * 0.7})` : `rgba(110,68,26,${skin.edgeWear * 0.55})`)
    ctx.fillStyle = edgeGrad
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }
}

export function drawFourStar(ctx, x, y, r, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(r, r)
  ctx.fillStyle = color
  const p = new Path2D('M0 -1 Q.08 -.12 .78 0 Q.09 .1 0 1 Q-.08 .12 -.78 0 Q-.09 -.1 0 -1Z')
  ctx.fill(p)
  ctx.restore()
}

// 通用矢量徽章库（8 种）
export function drawEmblem(ctx, emblem, x, y, size, color, accentColor = color) {
  if (!emblem || emblem === 'none') return
  ctx.save()
  ctx.translate(x, y)
  const s = size / 48
  ctx.scale(s, s)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  switch (emblem) {
    case 'tern':
      ctx.fill(new Path2D('M-34 6 C-22 -14 -8 -16 6 -8 C16 -22 30 -28 44 -34 C34 -18 22 -8 10 -2 C24 0 38 6 48 16 C30 10 14 8 0 10 L-12 22 L-6 8 C-16 6 -24 6 -34 6Z'))
      break
    case 'anchor':
      ctx.lineWidth = 3.2
      ctx.beginPath()
      ctx.arc(0, -24, 5.5, 0, TAU)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, -18)
      ctx.lineTo(0, 22)
      ctx.moveTo(-14, -10)
      ctx.lineTo(14, -10)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-22, 4)
      ctx.quadraticCurveTo(-20, 22, 0, 25)
      ctx.quadraticCurveTo(20, 22, 22, 4)
      ctx.stroke()
      ctx.fill(new Path2D('M-22 2 L-28 11 L-17 9Z M22 2 L28 11 L17 9Z'))
      break
    case 'compass':
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(0, 0, 26, 0, TAU)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, 0, 22, 0, TAU)
      ctx.stroke()
      for (let i = 0; i < 8; i++) {
        ctx.save()
        ctx.rotate(i * PI / 4)
        const r = i % 2 ? 15 : 22
        ctx.beginPath()
        ctx.moveTo(0, -r)
        ctx.lineTo(i % 2 ? 2.5 : 4.5, 0)
        ctx.lineTo(0, 0)
        ctx.closePath()
        ctx.fillStyle = i === 0 ? accentColor : color
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(0, -r)
        ctx.lineTo(i % 2 ? -2.5 : -4.5, 0)
        ctx.lineTo(0, 0)
        ctx.closePath()
        ctx.stroke()
        ctx.restore()
      }
      ctx.beginPath()
      ctx.arc(0, 0, 3.2, 0, TAU)
      ctx.fillStyle = accentColor
      ctx.fill()
      break
    case 'crown':
      ctx.fill(new Path2D('M-24 14 L-27 -12 L-11 0 L0 -18 L11 0 L27 -12 L24 14 Z'))
      ctx.fillRect(-24, 17, 48, 4.5)
      break
    case 'feather':
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(-22, 24)
      ctx.quadraticCurveTo(0, 4, 24, -24)
      ctx.stroke()
      ctx.fill(new Path2D('M24 -24 C6 -22 -14 -8 -16 14 C-4 14 18 -2 24 -24 Z'))
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.moveTo(-14, 12)
      ctx.quadraticCurveTo(4, -4, 21, -21)
      ctx.stroke()
      break
    case 'wreath':
      ctx.lineWidth = 1.8
      for (const side of [-1, 1]) {
        ctx.save()
        ctx.scale(side, 1)
        ctx.beginPath()
        ctx.arc(0, 0, 23, -PI * 0.42, PI * 0.45)
        ctx.stroke()
        for (let i = 0; i < 6; i++) {
          const a = -0.95 + i * 0.38
          ctx.save()
          ctx.translate(cos(a) * 23, sin(a) * 23)
          ctx.rotate(a + PI * 0.35)
          ctx.beginPath()
          ctx.ellipse(0, -4, 3.2, 7.2, 0, 0, TAU)
          ctx.fill()
          ctx.restore()
        }
        ctx.restore()
      }
      drawFourStar(ctx, 0, -24, 6, accentColor)
      break
    case 'star':
    default:
      drawFourStar(ctx, 0, 0, 24, color)
      ctx.save()
      ctx.rotate(PI / 4)
      drawFourStar(ctx, 0, 0, 13, accentColor)
      ctx.restore()
      break
  }
  ctx.restore()
}

// 印章圆形绘制（支持任意中文印章字样）
export function drawStampSeal(ctx, x, y, r, skin, text, sub = '', angle = -0.22) {
  if (!text) return
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.globalAlpha = 0.88
  const col = skin.seal
  ctx.strokeStyle = col
  ctx.fillStyle = col
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, TAU)
  ctx.stroke()
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.arc(0, 0, r - 4.5, 0, TAU)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.62, 0, TAU)
  ctx.stroke()

  // 顶部与底部短字或装饰点
  const topLabel = String(skin.header || '').slice(0, 10)
  if (topLabel) {
    drawArcText(ctx, topLabel, r * 0.78, 0, min(1.9, max(0.9, topLabel.length * 0.22)), r * 0.16, col, false)
  }
  drawFourStar(ctx, -r * 0.78, 0, r * 0.08, col)
  drawFourStar(ctx, r * 0.78, 0, r * 0.08, col)

  ctx.font = `700 ${round(r * (text.length > 2 ? 0.3 : 0.42))}px "Songti SC","Noto Serif CJK SC",serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text.slice(0, 6), 0, sub ? -r * 0.08 : 0, r * 1.1)
  if (sub) {
    ctx.font = `600 ${round(r * 0.18)}px "Courier New",monospace`
    ctx.fillText(sub.slice(0, 8), 0, r * 0.26, r * 0.95)
  }
  // 轻微旧章斑驳擦痕
  ctx.restore()
}

export function drawArcText(ctx, text, radius, midAngle, span, size, color, reverse = false) {
  const chars = Array.from(String(text || ''))
  if (!chars.length) return
  ctx.save()
  ctx.font = `700 ${round(size)}px "Songti SC","Noto Serif CJK SC",Georgia,serif`
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  chars.forEach((ch, i) => {
    const ratio = chars.length === 1 ? 0 : i / (chars.length - 1) - 0.5
    const a = midAngle + ratio * span * (reverse ? -1 : 1)
    ctx.save()
    ctx.translate(sin(a) * radius, -cos(a) * radius)
    ctx.rotate(a + (reverse ? PI : 0))
    ctx.fillText(ch, 0, 0)
    ctx.restore()
  })
  ctx.restore()
}

// 通用中文/西文混合自动换行
export function wrapText(ctx, text, maxWidth) {
  const lines = []
  const paragraphs = String(text || '').split(/\r?\n/)
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('')
      continue
    }
    let line = ''
    for (const ch of Array.from(para)) {
      const test = line + ch
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line)
        line = ch
      } else {
        line = test
      }
    }
    if (line) lines.push(line)
  }
  return lines.length ? lines : ['']
}

// 视口可见性监听
export function observeVisible(el, onChange) {
  if (typeof IntersectionObserver !== 'function') {
    onChange(true)
    return () => {}
  }
  const obs = new IntersectionObserver(entries => {
    const visible = entries.some(e => e.isIntersecting)
    onChange(visible)
  }, { rootMargin: '120px' })
  obs.observe(el)
  return () => obs.disconnect()
}

export function createEl(tag, props, ...children) {
  const node = document.createElement(tag)
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === false || v == null) continue
      if (k === 'className') node.className = v
      else if (k === 'text') node.textContent = v
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v)
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v)
      else if (v === true) node.setAttribute(k, '')
      else node.setAttribute(k, String(v))
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child)
  }
  return node
}

export function hexToRgba(hex, alpha) {
  const h = String(hex || '#000000').replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0').slice(0, 6)
  const r = parseInt(full.slice(0, 2), 16) || 0
  const g = parseInt(full.slice(2, 4), 16) || 0
  const b = parseInt(full.slice(4, 6), 16) || 0
  return `rgba(${r},${g},${b},${clamp(alpha)})`
}
