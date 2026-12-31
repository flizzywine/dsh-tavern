// universal-scroll.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

const PI = Math.PI,
  TAU = 2 * PI,
  clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)),
  mix = (a, b, t) => a + (b - a) * t,
  ease = (t) => ((t = clamp(t)), t * t * (3 - 2 * t))
const song = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif',
  kai = '"Kaiti SC","STKaiti","KaiTi",' + song,
  sans = 'system-ui,"Microsoft YaHei",sans-serif'
function random(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
function surface(w, h, d = 2) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  c.width = Math.ceil(w * d)
  c.height = Math.ceil(h * d)
  const g = c.getContext('2d')
  g.scale(d, d)
  g.lineJoin = g.lineCap = 'round'
  return g
}
function free(c) {
  if (c) {
    c.width = 0
    c.height = 0
  }
}
function gradient(g, x, y, X, Y, ...colors) {
  const a = g.createLinearGradient(x, y, X, Y)
  colors.forEach((c, i) => (Array.isArray(c) ? a.addColorStop(...c) : a.addColorStop(i / (colors.length - 1), c)))
  return a
}
function rect(g, x, y, w, h, c) {
  g.fillStyle = c
  g.fillRect(x, y, w, h)
}
function line(g, x, y, X, Y, c, w = 1) {
  g.strokeStyle = c
  g.lineWidth = w
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(X, Y)
  g.stroke()
}
function oval(g, x, y, w, h, c, stroke = 0, angle = 0) {
  g.beginPath()
  g.ellipse(x, y, w, h, angle, 0, TAU)
  if (stroke) {
    g.lineWidth = stroke
    g.strokeStyle = c
    g.stroke()
  } else {
    g.fillStyle = c
    g.fill()
  }
}
function path(g, p, c, w = 0) {
  if (typeof p === 'string') p = new Path2D(p)
  if (w) {
    g.lineWidth = w
    g.strokeStyle = c
    g.stroke(p)
  } else {
    g.fillStyle = c
    g.fill(p)
  }
}
function shadow(g, col, blur, y = 0, x = 0) {
  const m = g.getTransform(),
    d = Math.hypot(m.a, m.b)
  g.shadowColor = col
  g.shadowBlur = blur * d
  g.shadowOffsetY = y * d
  g.shadowOffsetX = x * d
}
function text(g, t, x, y, font, c, a = 'center', w) {
  if (!t) return
  g.textAlign = a
  g.font = font
  g.fillStyle = c
  if (w) g.fillText(t, x, y, w)
  else g.fillText(t, x, y)
}
function cover(g, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width,
    ih = img.naturalHeight || img.height
  if (!iw || !ih) return false
  const k = Math.max(w / iw, h / ih)
  try {
    g.drawImage(img, (iw - w / k) / 2, (ih - h / k) / 2, w / k, h / k, x, y, w, h)
    return true
  } catch {
    return false
  }
}
// 一、SurfaceSkin · 纸基、独立轴材、金工、纤维方向和表面反光。名字只用于皮肤选择。
const presets = {
  parchment: {
    name: '羊皮古卷',
    paper: '#ead098',
    ink: '#392518',
    accent: '#864024',
    rule: '#a96e30',
    rod: '#69371e',
    metal: 'brass',
    cord: '#842e24',
    thread: '#f7aa68',
    face: song,
    title: kai,
    tooth: 1.6,
    sheen: 0.21,
    seed: 51,
  },
  xuan: {
    name: '宣纸水墨',
    paper: '#f0ede0',
    ink: '#222e2c',
    accent: '#9a3528',
    rule: '#66796e',
    rod: '#242e2a',
    metal: 'pewter',
    cord: '#2a554b',
    thread: '#b5c7a0',
    face: kai,
    title: kai,
    tooth: 1.18,
    sheen: 0.11,
    seed: 104,
  },
  cotton: {
    name: '旧棉纸',
    paper: '#e4d6b8',
    ink: '#373b38',
    accent: '#785039',
    rule: '#8e7050',
    rod: '#935936',
    metal: 'bronze',
    cord: '#585f62',
    thread: '#e2c8a0',
    face: song,
    title: song,
    tooth: 2.1,
    sheen: 0.12,
    seed: 27,
  },
  midnight: {
    name: '暗夜烫金',
    paper: '#172437',
    ink: '#f7e2b4',
    accent: '#e5bd67',
    rule: '#c7964b',
    rod: '#191920',
    metal: 'gold',
    cord: '#70243b',
    thread: '#f4bc7a',
    face: song,
    title: song,
    tooth: 0.63,
    sheen: 0.32,
    seed: 76,
  },
  drafting: {
    name: '现代绘图纸',
    paper: '#e6efed',
    ink: '#133b50',
    accent: '#066e80',
    rule: '#3d8996',
    rod: '#597583',
    metal: 'steel',
    cord: '#1b5167',
    thread: '#b3edeb',
    face: sans,
    title: sans,
    tooth: 0.28,
    sheen: 0.16,
    seed: 13,
  },
}
const metals = {
  brass: ['#301909', '#825021', '#e3af57', '#fff2b3', '#975727', '#4a280f', '#c89547'],
  bronze: ['#281a12', '#794627', '#c08956', '#ffdaa0', '#8a5631', '#432413', '#a26d43'],
  gold: ['#431e0c', '#a5611f', '#f5c256', '#fff6c9', '#b37721', '#542d0c', '#dfae42'],
  pewter: ['#1b2929', '#576563', '#a29f8a', '#f6f1d3', '#918b74', '#383e38', '#c6bda1'],
  steel: ['#182635', '#63818e', '#cad8db', '#ffffff', '#89a1ad', '#334957', '#a6b6bb'],
}
const signs = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
function resolveSkin(s = {}) {
  s = s || {}
  const key = Object.keys(presets).find((k) => k === s.preset || presets[k].name === s.preset) || 'parchment',
    labels = { header: '典 藏  ·  手 卷', stamp: '藏本', seal: '启封', subtitle: '', ...s.labels }
  for (const k in labels) labels[k] = String(labels[k] ?? '').trim()
  const mark = signs.find((k) => k === String(s.emblem).toLowerCase()) || 'compass'
  return { ...presets[key], key, labels, mark, colors: metals[presets[key].metal] }
}
// 每个配方只生成一次全局无缝底纹；逐像素噪声只在这里求值，绝不放进动画循环。
const stocks = new Map()
function stock(s) {
  if (stocks.has(s.key)) return stocks.get(s.key)
  const n = 512,
    g = surface(256, 256),
    r = random(s.seed),
    im = g.createImageData(n, n),
    data = im.data,
    base = [1, 3, 5].map((i) => parseInt(s.paper.slice(i, i + 2), 16))
  const night = s.key === 'midnight',
    draft = s.key === 'drafting',
    rag = s.key === 'cotton',
    hide = s.key === 'parchment',
    rice = s.key === 'xuan'
  const levels = [4, 8, 32, 128].map((k) => {
    const v = Float32Array.from({ length: k * k }, () => r() - 0.5)
    return (x, y) => {
      let u = (x * k) / n,
        t = (y * k) / n,
        i = u | 0,
        j = t | 0,
        a = ease(u - i),
        b = ease(t - j),
        h = (i + 1) % k,
        z = (j + 1) % k
      return mix(mix(v[j * k + i], v[j * k + h], a), mix(v[z * k + i], v[z * k + h], a), b)
    }
  })
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = (y * n + x) * 4,
        f = levels[0](x, y) * 0.75 + levels[1](x, y) * 0.65 + levels[2](x, y) * 0.4 + levels[3](x, y) * 0.37
      let v = (r() - 0.5) * (draft ? 6 : night ? 9 : 16) + f * (hide ? 25 : rag ? 16 : rice ? 10 : 6)
      if (rag) v += Math.sin((TAU * x) / 4) * 2 + Math.sin((TAU * y) / 8) * 1.8
      if (night) v += Math.sin(((x + y) * TAU) / 4) * 1.3
      if (hide) v -= Math.max(0, 0.16 - Math.abs(f + 0.19)) * 22
      for (let i = 0; i < 3; i++) data[p + i] = base[i] + v * (hide ? 0.78 + i * 0.23 : 1)
      data[p + 3] = 255
    }
  g.putImageData(im, 0, 0)
  for (let i = 0; i < (draft ? 1100 : 4900); i++) {
    const x = r() * 256,
      y = r() * 256,
      a = rice ? (r() - 0.5) * 1.6 : r() * TAU,
      len = 0.25 + r() ** 4 * (rice ? 18 : rag ? 7 : 3.2)
    line(
      g,
      x,
      y,
      x + len * Math.cos(a),
      y + len * Math.sin(a),
      r() < 0.5 ? (night ? '#ffe9c712' : '#472e1816') : night ? '#050a1755' : '#ffffeb50',
      0.15 + r() * (rag ? 0.88 : 0.48),
    )
  }
  if (hide || rag) {
    for (let i = 0; i < 165; i++) {
      let x = r() * 256,
        y = r() * 256,
        t = 0.14 + r() ** 5 * 2
      oval(g, x, y, t, t * 0.76, '#92532523')
      if (i % 4 === 0) oval(g, x, y, t * 1.9, t * 1.4, '#773d181a', 0.35)
    }
  }
  if (night)
    for (let i = 0; i < 270; i++)
      oval(g, r() * 256, r() * 256, 0.2 + r() ** 5 * 1.2, 0.3, '#efc77758', 0, r() * PI)
  if (draft)
    for (let i = 0; i < 256; i += 8) {
      const c = i % 32 ? '#40798e21' : '#40798e42'
      line(g, i + 0.25, 0, i + 0.25, 256, c, 0.5)
      line(g, 0, i + 0.25, 256, i + 0.25, c, 0.5)
    }
  if (rice) for (let i = 0; i < 256; i += 4) line(g, 0, i, 256, i, '#7966470c', 0.5)
  stocks.set(s.key, g.canvas)
  return g.canvas
}
// 二、公共矢量徽章。路径始终在同一枚印模的坐标内，图片槽可取代印模。
function emblem(g, s, img, x, y, r, color) {
  if (!img && s.mark === 'none') return
  g.save()
  g.translate(x, y)
  g.scale(r / 20, r / 20)
  if (img) {
    g.save()
    g.beginPath()
    g.arc(0, 0, 20, 0, TAU)
    g.clip()
    let ok = cover(g, img, -20, -20, 40, 40)
    g.restore()
    if (ok) {
      g.restore()
      return
    }
  }
  const draw = (p, w = 1.8) => path(g, p, color, w),
    ring = (r, w = 1.5) => oval(g, 0, 0, r, r, color, w)
  switch (s.mark) {
    case 'compass':
      ring(16, 0.9)
      ring(12, 0.5)
      for (let i = 0; i < 8; i++) {
        g.rotate(PI / 4)
        let a = i % 2 ? 20 : 12
        draw(`M0 0 L0 -${a} L3 -3Z`, 0)
        draw(`M0 -${a} L-3 -3 L0 0`, 0.8)
      }
      ring(2)
      break
    case 'star':
      for (let i = 0; i < 5; i++) {
        g.rotate(TAU / 5)
        draw('M0 0L0 -20L4.9 -6.7Z', 0)
        draw('M0 -20L-4.9 -6.7L0 0', 1.1)
      }
      break
    case 'anchor':
      oval(g, 0, -13, 4, 4, color, 2.2)
      draw('M0 -9V17M-9 -5H9M-17 4Q-14 15 0 17Q14 15 17 4', 2.6)
      draw('M-19 0L-11 6L-18 9ZM19 0L11 6L18 9Z', 0)
      break
    case 'wing':
      draw('M-17 14Q-11 -11 19 -16Q12 -4 1 -2L14 -5Q9 4 -4 5L5 5Q0 12 -12 11Z')
      draw('M-17 16Q-6 1 12 -10', 1)
      break
    case 'crown':
      draw('M-15 9L-19 -10L-8 -2L0 -14L8 -2L19 -10L15 9ZM-14 14H14M-14 5H14', 2)
      for (const [a, b] of [
        [-18, -12],
        [18, -12],
        [0, -16],
      ])
        oval(g, a, b, 2, 2, color)
      break
    case 'seal':
      for (let i = 0; i < 12; i++) {
        g.rotate(PI / 6)
        oval(g, 0, -11, 3.35, 7, color, 1.3)
      }
      ring(6)
      ring(2)
      break
    case 'gear':
      for (let i = 0; i < 10; i++) {
        g.rotate(TAU / 10)
        draw('M-4 -13L-2.8 -18.5H2.8L4 -13', 2)
      }
      ring(13.4, 2)
      ring(6, 2.5)
      break
    case 'crest':
      draw('M0 -17Q7 -12 16 -12Q18 9 0 19Q-18 9 -16 -12Q-7 -12 0 -17Z', 2)
      draw('M0 -12V14Q11 6 11 -8ZM-11 -7H0V0H-10Z', 0)
      break
  }
  g.restore()
}
// 三、离屏图板 · 先按实际字体排版，再把可见区和两侧弧面所需的纸带按块光栅化。
const segmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
function wrap(g, value, width) {
  const out = [],
    tail = /^[，。！？：；、）》】」』”’…％,.!?:;%)\]}]/u,
    head = /[（《【「『“‘(\[{]$/u
  for (const para of value.split(/\r\n?|\n/)) {
    let row = ''
    const fits = (t) => g.measureText(t).width <= width
    function put(t) {
      if (!row && !t.trim()) return
      if (fits(row + t)) {
        row += t
        return
      }
      if (!fits(t) && Array.from(t).length > 1 && /^[\x00-\x7f]+$/.test(t)) {
        for (const ch of t) put(ch)
        return
      }
      let carry = ''
      if (t.trim()) {
        const a = Array.from(row.trimEnd())
        while (a.length > 1 && (head.test(a[a.length - 1]) || tail.test(carry + t))) carry = a.pop() + carry
        row = a.join('')
        if (!fits(carry + t)) {
          row += carry
          carry = ''
        }
      }
      if (row.trim()) out.push(row.trimEnd())
      row = carry + t.trimStart()
    }
    for (const token of para.match(/[a-zA-Z0-9_]+(?:[’'-][a-zA-Z0-9_]+)*|[ \t]+|[^a-zA-Z0-9_ \t]+/gu) || []) {
      if (/^[a-zA-Z0-9_ \t]/.test(token)) put(token)
      else if (segmenter) {
        for (const { segment } of segmenter.segment(token)) put(segment)
      } else for (const c of token) put(c)
    }
    if (row || !para.trim()) out.push(row.trimEnd())
  }
  return out
}
function layout(s, fields, W) {
  const P = W - 74,
    X = P / 2,
    m = clamp(P * 0.092, 24, 43),
    w = P - 2 * m,
    rows = [],
    g = surface(1, 1, 1),
    l = s.labels,
    fs = clamp(W * 0.039, 17, 20),
    title = clamp(W * 0.061, 24, 32)
  let y = 36
  const add = (kind, h, extra = {}) => {
    rows.push({ kind, y: y + h / 2, h, ...extra })
    y += h
  }
  function block(t, font, height, c, align = 'center', width = w) {
    if (!t) return
    g.font = font
    for (const a of wrap(g, t, width))
      add('line', height, { font, t: a, c, align, x: align === 'left' ? m : align === 'right' ? P - m : X })
  }
  block(l.header, '600 12px ' + song, 19, s.rule)
  if (l.header) y += 7
  add('motif', 44)
  y += 10
  if (fields[0]) {
    block(fields[0], '600 ' + title + 'px ' + s.title, title * 1.4, s.ink)
    y += 6
  }
  if (l.subtitle) {
    block(l.subtitle, '13px ' + s.face, 21, s.accent)
    y += 4
  }
  if (fields[1]) {
    add('rule', 22)
    y += 9
    block(fields[1], fs + 'px ' + s.face, Math.round(fs * 1.82), s.ink, 'left')
    y += 9
  }
  if (fields[2]) {
    y += 12
    block(fields[2], fs - 1 + 'px ' + s.title, Math.round(fs * 1.6), s.ink, 'right')
  }
  if (l.stamp) {
    y += 9
    const font = 'bold 14px ' + s.title
    g.font = font
    const lines = wrap(g, l.stamp, w - 22)
    for (let i = 0; i < lines.length; i++)
      add('stamp', 28, { font, t: lines[i], width: Math.min(w, g.measureText(lines[i]).width + 17) })
  }
  y += 12
  add('end', 17)
  const L = Math.ceil(Math.max(259, y + 37)),
    C = Math.min(L, clamp(W * 1.16, 428, 545))
  free(g.canvas)
  return { P, X, m, w, L, C, rows, W }
}
function ornament(g, x, y, r, c, mode) {
  g.save()
  g.translate(x, y)
  g.scale(r, r)
  if (mode === 'drafting') {
    path(g, 'M-6 0H6M0 -6V6', c, 0.7)
    oval(g, 0, 0, 3.5, 3.5, c, 0.5)
  } else {
    path(g, 'M-5 0Q-1 -.8 0 -6Q1 -.8 5 0Q1 .8 0 6Q-1 .8 -5 0', c)
    for (const d of [-8, 8]) oval(g, d, 0, 0.9, 0.9, c)
  }
  g.restore()
}
function decorate(g, s, img, b, v) {
  const { P, m, X } = b,
    { kind, y } = v,
    night = s.key === 'midnight'
  g.save()
  if (kind === 'line') {
    g.textBaseline = 'middle'
    if (night && v.c !== s.ink) {
      text(g, v.t, v.x, y + 0.85, v.font, '#060d1a', v.align)
    }
    const c =
      night && (v.c !== s.ink || v.font.startsWith('600'))
        ? gradient(g, m, y, P - m, y, '#c38b37', '#fff1b4', '#dda256', '#fff1ae', '#c6892c')
        : v.c
    text(g, v.t, v.x, y, v.font, c, v.align)
  }
  if (kind === 'motif') {
    const has = img || s.mark !== 'none'
    for (const d of [-1, 1]) {
      line(g, X + d * (has ? 26 : 12), y, X + d * (X - m), y, s.rule + '9e', 0.68)
      ornament(g, X + d * (X - m), y, 0.6, s.rule, s.key)
    }
    if (has) {
      oval(g, X, y, 20, 20, s.rule + '99', 0.65)
      oval(g, X, y, 18, 18, s.rule + '88', 0.46)
      emblem(g, s, img, X, y, 15, s.accent)
    } else ornament(g, X, y, 1, s.rule, s.key)
  }
  if (kind === 'stamp') {
    g.translate(P - m - v.width / 2, y)
    g.rotate(-0.045)
    g.globalAlpha = 0.84
    g.strokeStyle = s.accent
    g.lineWidth = 1.3
    g.strokeRect(-v.width / 2, -12, v.width, 24)
    g.lineWidth = 0.5
    g.strokeRect(-v.width / 2 + 2, -10, v.width - 4, 20)
    text(g, v.t, 0, 5, v.font, s.accent)
    const k = random(3)
    for (let i = 0; i < 64; i++) rect(g, (k() - 0.5) * v.width, k() * 24 - 12, k() * 1.6, 0.7, s.paper + '99')
  }
  if (kind === 'rule' || kind === 'end') {
    const w = kind === 'end' ? X - m : P * 0.18
    for (const d of [-1, 1]) line(g, X + d * 11, y, X + d * w, y, s.rule + 'b0', 0.74)
    ornament(g, X, y, 0.9, s.rule, s.key)
  }
  g.restore()
}
// 纸带有正、负坐标，滚筒外圈同样从这张纸取样。块间多画两点出血，不创建超长画布。
const CH = 384,
  BLEED = 2
function sheetBlock(b, s, images, index) {
  const { P, L, rows, X } = b,
    Y = index * CH - BLEED,
    H = CH + 2 * BLEED,
    g = surface(P, H),
    r = random(2771 + index),
    night = s.key === 'midnight',
    draft = s.key === 'drafting'
  g.translate(0, -Y)
  const edge = (k, t) =>
    0.75 +
    s.tooth *
      (0.74 +
        0.33 * Math.sin(t * 0.057 + k * 4) +
        0.25 * Math.sin(t * 0.28) +
        0.22 * Math.cos(t * 1.937 + k) +
        Math.max(0, Math.sin(t * 0.091 + k) - 0.95) * 23)
  const outline = new Path2D()
  for (let t = Y; t <= Y + H; t++) outline.lineTo(edge(0, t), t)
  for (let t = Y + H; t >= Y; t--) outline.lineTo(P - edge(1, t), t)
  outline.closePath()
  g.save()
  g.clip(outline)
  const tile = stock(s)
  for (let t = Math.floor(Y / 256) * 256; t < Y + H; t += 256)
    for (let x = 0; x < P; x += 256) g.drawImage(tile, x, t, 256, 256)
  if (images.landscape) {
    // 保持画首和卷尾的比例，长文只拉伸中间的素纸。
    const img = images.landscape
    const h = Math.round(P * 0.3)
    const edgeHeight = img.height / 5
    g.drawImage(img, 0, 0, img.width, edgeHeight, 0, 0, P, h)
    g.drawImage(img, 0, edgeHeight, img.width, img.height - 2 * edgeHeight, 0, h, P, L - 2 * h)
    g.drawImage(img, 0, img.height - edgeHeight, img.width, edgeHeight, 0, L - h, P, h)
  }
  if (images.paper) {
    const h = Math.round(clamp(P * 1.5, 400, 720))
    for (let t = Math.floor(Y / h) * h; t < Y + H; t += h) cover(g, images.paper, 0, t, P, h)
  }
  // 平面图之上仍然有折痕、压边、纤维与装帧线。
  if (s.key === 'xuan' && !images.paper) {
    for (let i = 0; i < 16; i++) {
      let a = r() < 0.5 ? 0 : P,
        t = Y + 45 + r() * (H - 90),
        u = 20 + r() * 70,
        bloom = g.createRadialGradient(a, t, 1, a, t, u)
      bloom.addColorStop(0, '#3f534b14')
      bloom.addColorStop(1, '#5f746600')
      rect(g, 0, Y, P, H, bloom)
    }
  }
  if (!draft) {
    for (let i = 0; i < 4; i++) {
      let t = Y + 22 + r() * (H - 44),
        q = r() * 17 - 7
      rect(
        g,
        0,
        t - 17,
        P,
        40,
        gradient(g, 0, t - 5, (-q * 10) / P, t + 5, '#00000000', '#5036180c', '#ffffff12', '#ffffff00'),
      )
    }
  }
  for (const side of [0, 1]) {
    g.save()
    if (side) {
      g.translate(P, 0)
      g.scale(-1, 1)
    }
    rect(
      g,
      0,
      Y,
      32,
      H,
      gradient(
        g,
        0,
        0,
        32,
        0,
        night ? '#03050acd' : draft ? '#42769048' : '#5d3011ae',
        [0.12, night ? '#97643063' : '#85481f46'],
        [0.37, '#84441818'],
        '#70431700',
      ),
    )
    line(g, 12, Y, 12, Y + H, s.rule + 'a8', 0.86)
    line(g, 15, Y, 15, Y + H, s.rule + '74', 0.45)
    for (let t = Math.floor(Y / 48) * 48; t < Y + H + 12; t += 48) {
      if (draft) {
        for (let j = 0; j < 48; j += 4) line(g, 6, t + j, j % 16 ? 9 : 12, t + j, s.rule, 0.55)
      } else ornament(g, 13.5, t, 0.49, s.rule, s.key)
    }
    for (let i = 0; i < 290; i++) {
      let x = r() ** 2 * 10,
        t = Y + r() * H
      line(g, x, t, x + r() * 2.8, t + r() * 3 - 1.5, r() < 0.42 ? '#fff9cc68' : '#48251145', 0.22 + r() * 0.52)
    }
    for (const a of [0, 1]) {
      g.save()
      if (a) {
        g.translate(0, L)
        g.scale(1, -1)
      }
      line(g, 12, 17, X + 0.1, 17, s.rule + 'ab', 0.82)
      line(g, 15, 20, X + 0.1, 20, s.rule + '80', 0.48)
      if (!draft) {
        g.translate(12, 17)
        path(g, 'M0 20Q3 7 15 7Q24 7 19 13Q15 16 15 10Q14 4 32 0M0 28C6 23 11 17 8 13C4 9 3 19 8 17', s.rule, 0.9)
        ornament(g, 3, 3, 0.65, s.rule, s.key)
      }
      g.restore()
    }
    g.restore()
  }
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const q = (lo + hi) >> 1
    if (rows[q].y < Y - 48) lo = q + 1
    else hi = q
  }
  for (let i = lo; i < rows.length && rows[i].y < Y + H + 48; i++) decorate(g, s, images.emblem, b, rows[i])
  path(g, outline, night ? '#a57940aa' : '#6e41287f', 1.5)
  g.restore()
  return g.canvas
}
// 轴杆和车削轴头分别制板；body 只贴杆身，不改变金属轴套及纸的光学特性。
function spindle(b, s, img) {
  const { W } = b,
    g = surface(W, 48),
    k = random(872),
    M = s.colors
  g.translate(0, 24)
  rect(g, 12, -9, W - 24, 18, s.rod)
  if (img) cover(g, img, 12, -9, W - 24, 18)
  if (s.key === 'drafting') {
    for (let i = 0; i < 18; i++) line(g, 12, i - 9, W - 12, i - 9, '#d5e7e86e', 0.35)
  } else
    for (let i = 0; i < 67; i++) {
      let t = k() * 18 - 9
      path(
        g,
        `M12 ${t} Q${W / 2} ${t + k() * 3 - 1.5} ${W - 12} ${t + 0.4}`,
        k() < 0.5 ? '#160b0640' : '#ffe5a42d',
        0.22 + k() * 0.52,
      )
    }
  rect(g, 12, -9, W - 24, 18, gradient(g, 0, -9, 0, 9, '#000000ad', '#fff7cd61', '#ffffff0a', '#080706b8'))
  for (const flip of [false, true]) {
    g.save()
    if (flip) {
      g.translate(W, 0)
      g.scale(-1, 1)
    }
    function turn(x, a, h, metal = true) {
      const fill = metal
        ? gradient(g, 0, -h, 0, h, ...M)
        : gradient(g, 0, -h, 0, h, '#140d09', s.rod, '#b57648', s.rod, '#1f120f', s.rod)
      oval(g, x, -0.1, Math.min(3, a * 0.5), h, M[0])
      rect(g, x, -h, a, 2 * h, fill)
      oval(g, x + a, 0, 1.1, h, fill)
      oval(g, x + 0.4, 0, Math.min(1.8, a * 0.46), h, M[0] + '96')
      line(g, x + 0.7, -h * 0.76, x + 0.7, h * 0.6, M[3] + '9e', 0.55)
      line(g, x + 1, -h * 0.32, x + a, -h * 0.32, '#fffae5ac', 0.64)
    }
    turn(6, 5, 7)
    turn(10, 5, 11, s.key === 'drafting' || s.key === 'midnight')
    turn(14, 3, 12)
    turn(16.5, 1.5, 10.5)
    turn(27, 2, 10.5)
    turn(29, 4, 15)
    turn(32, 3, 16.5)
    turn(35, 3, 13)
    turn(37, 4, 18)
    for (let j = -12; j < 13; j += 3) line(g, 30, j, 32, j + 1, M[0] + 'b0', 0.54)
    oval(g, 6, 0, 2.5, 6, M[1])
    oval(g, 6, 0, 1.6, 4.6, M[4])
    oval(g, 5.8, -2, 0.8, 1.5, M[3])
    g.restore()
  }
  return g.canvas
}
// 绑绳印扣与烫字。松开时绳、绳尾、扣各有独立位移。
function clasp(s, img) {
  const g = surface(96, 100),
    M = s.colors,
    k = random(37)
  g.translate(48, 42)
  const metal = gradient(g, -24, -31, 19, 32, M[1], M[3], M[2], M[4], M[1], M[3])
  oval(g, 0, 0, 31, 31, M[0])
  oval(g, 0, -1, 30.5, 30.5, metal)
  oval(g, 0, -1, 28.2, 28.2, M[0], 0.85)
  oval(g, 0, -1, 25.8, 25.8, gradient(g, 0, -26, 0, 26, '#180f0d', s.cord, s.cord, '#281014'))
  oval(g, 0, -1, 24, 24, M[2], 0.85)
  for (let i = 0; i < 76; i++) {
    let t = (i / 76) * TAU
    oval(g, Math.sin(t) * 27, Math.cos(t) * 27 - 1, 0.68, 0.68, M[i % 2 ? 0 : 3])
  }
  for (let i = 0; i < 160; i++) {
    let a = k() * TAU,
      t = Math.sqrt(k()) * 22
    oval(g, t * Math.sin(a), t * Math.cos(a) - 1, k() * 0.65, 0.34, '#fff3d235')
  }
  emblem(g, s, img, 0, 0.4, 19, M[0])
  emblem(g, s, img, 0, -1, 19, metal)
  oval(g, -8, -15, 10, 2.5, '#fff9d825', 0, -0.46)
  if (s.labels.seal) {
    const label = s.labels.seal
    g.font = 'bold 12px ' + s.title
    let w = clamp(g.measureText(label).width + 14, 40, 90)
    rect(g, -w / 2, 29, w, 20, M[0])
    rect(g, -w / 2 + 1, 30, w - 2, 18, metal)
    rect(g, -w / 2 + 2, 31, w - 4, 16, s.cord)
    text(g, label, 0, 43, 'bold 12px ' + s.title, M[3], 'center', w - 7)
  }
  return g.canvas
}
function plates(b, s, images) {
  const chunks = new Map(),
    rod = spindle(b, s, images.body),
    badge = clasp(s, images.emblem),
    windowG = surface(b.P, b.C + 288),
    paper = windowG.canvas
  let origin = Infinity
  function prepare(start, p) {
    if (start - 118 >= origin && p + 118 <= origin + paper.height / 2) return
    origin = Math.floor(start) - 143
    const end = origin + paper.height / 2
    windowG.clearRect(0, 0, b.P, paper.height / 2)
    let first = Math.floor(origin / CH),
      last = Math.floor(end / CH)
    for (const [i, c] of chunks)
      if (i < first - 1 || i > last + 1) {
        free(c)
        chunks.delete(i)
      }
    for (let i = first; i <= last; i++) {
      if (!chunks.has(i)) chunks.set(i, sheetBlock(b, s, images, i))
      windowG.drawImage(chunks.get(i), 0, BLEED * 2, b.P * 2, CH * 2, 0, i * CH - origin, b.P, CH)
    }
  }
  return {
    rod,
    badge,
    paper,
    prepare,
    source: (t) => (t - origin) * 2,
    dispose() {
      for (const c of [...chunks.values(), paper, rod, badge]) free(c)
      chunks.clear()
    },
  }
}
// 四、物理引擎 · p 是下轴放出的弧长，超过阅读视窗的纸由上轴收走；半径平方随剩纸量变化。
function geometry(p, L, C) {
  const flat = 8 + Math.min(p, C) * (1 - 8 / C),
    start = p - flat,
    k = 850 / (L + 320)
  return { flat, start, rt: Math.sqrt(484 + k * (Math.max(0, start) + 65)), rb: Math.sqrt(400 + k * (L - p + 70)) }
}
function turn(p, L, C, dir) {
  const d = C * 0.84
  return dir > 0 ? Math.min(L, p < C - 1 ? C : p + d) : p <= C + 1 ? 0 : Math.max(C, p - d)
}
function thread(g, s, d, w = 7) {
  const p = new Path2D(d)
  g.save()
  shadow(g, '#100906b8', 3, 3, 1)
  path(g, p, '#1a0e0c', w + 1.8)
  g.shadowColor = 'transparent'
  path(g, p, s.cord, w)
  g.translate(-0.5, -1)
  path(g, p, s.thread + '85', w * 0.38)
  g.setLineDash([0.9, 2.25])
  path(g, p, '#190a0a8a', w * 0.88)
  g.translate(-0.7, -0.48)
  path(g, p, s.thread + 'c9', 0.85)
  g.restore()
}
function binding(g, s, badge, x, y, h, q, dx) {
  if (q >= 0.999) return
  const stretch = clamp(dx, -100, 100),
    v = q * q
  g.save()
  g.translate(x, y)
  g.globalAlpha = 1 - ease((q - 0.52) / 0.48)
  const H = h + 4
  for (let d of [-1, 1]) {
    g.save()
    g.scale(d, 1)
    g.translate(v * 93, 0)
    thread(g, s, `M${13 + v * 32} ${-H} Q21 ${-H * 0.6} 7 0 Q11 ${H * 0.5} ${13 + v * 35} ${H}`, 8)
    thread(g, s, `M9 -4 C${44 + q * 54} ${-56 + v * 34} ${87 + q * 39} ${9 + q * 19} 12 4`, 6.5)
    const u = 39 + v * 40,
      t = H + 11 + Math.sin(q * 5 + d) * 9
    thread(g, s, `M4 6 C45 26 16 50 ${u} ${t}`, 5)
    g.translate(u, t)
    g.rotate(-0.26 - 0.4 * q)
    for (let i = -6; i <= 6; i++)
      line(g, i * 0.39, 1, i * 1.1, 20 + Math.cos(i * 7) * 2, i % 3 ? s.cord : s.thread, 1.5)
    rect(g, -4, -2, 8, 8, gradient(g, -4, 0, 4, 0, ...s.colors))
    g.restore()
  }
  g.translate(stretch * 0.6, q * 67)
  g.rotate(-0.07 + q * 0.48 + stretch * 0.003)
  shadow(g, '#140a05ba', 7, 5, 2)
  g.drawImage(badge, -48, -42, 96, 100)
  g.restore()
}
function paintStage(g, b, s, a, p, release, tilt, hand, velocity) {
  const { W, P, C, L } = b,
    { flat, start, rt, rb } = geometry(p, L, C),
    top = 64,
    A = top + rt,
    B = A + flat,
    bot = B + rb,
    mid = W / 2,
    base = 37,
    light = clamp(velocity / 1050, -1, 1),
    tension = clamp(p / 90),
    bend = (tilt * 380 + hand * 0.035) * tension
  const H = Math.ceil(Math.max(249, bot + rb + 36)),
    high = C + 255
  g.clearRect(0, 0, W, high)
  a.prepare(start, p)
  function pose(f) {
    const t = clamp(f)
    return [
      bend * t + Math.sin(t * PI) * light * 2.4,
      tilt * t * tension,
      1 + 0.009 * Math.sin(PI * t) * tension + 0.005 * t * light,
    ]
  }
  function local(y, f) {
    const [x, sl, k] = pose(f)
    g.translate(mid + x, y)
    g.transform(k, sl, 0, 1, 0, 0)
    g.translate(-mid, 0)
  }
  // 桌面投影、压在纸下的轴和轴端偏心刻度。
  g.save()
  shadow(g, '#24160852', 14 + Math.abs(light) * 4, 9, 3)
  rect(g, base + 5, A - 4, P - 10, flat + 9, '#2b1a1533')
  g.restore()
  function axle(y, R, f, t) {
    g.save()
    local(y, f)
    g.save()
    shadow(g, '#140b06ad', 9 + 4 * Math.abs(light), 6 + Math.abs(light) * 4, 2)
    rect(g, base + 2, -R + 1, P - 4, R * 2 - 2, '#36220e')
    g.drawImage(a.rod, 0, -24, W, 48)
    g.restore()
    for (const side of [0, 1]) {
      g.save()
      if (side) {
        g.translate(W, 0)
        g.scale(-1, 1)
      }
      for (let i = 0; i < 8; i++) {
        const z = (i * PI) / 4 + t
        if (Math.cos(z) > 0) line(g, 19, 8 * Math.sin(z), 26, 8 * Math.sin(z) + 0.4, '#ffe1a94d', 0.85)
      }
      oval(g, 31, -4 + 2 * Math.sin(t), 1.3, 1.2, s.colors[3] + 'af')
      for (let j = 0; j < 5; j++) {
        let r = R - j * 2.05
        oval(g, 39, 0, 3.85 - j * 0.31, r, j % 2 ? s.paper : s.key === 'midnight' ? '#9f753a' : '#92632e')
        oval(g, 38.7, 0, 3.3 - j * 0.3, r - 0.73, s.paper)
      }
      g.restore()
    }
    g.restore()
  }
  axle(top, rt, 0, start / rt)
  axle(bot, rb, 1, p / rb)
  // 纸面沿轴向逐带投影。弧面按等弧长分片、屏幕按余弦压缩；平面的拖拽偏斜与端点共用变换。
  function strip(t, u, y, h, f, over = 0.57) {
    g.save()
    local(y, f)
    g.drawImage(a.paper, 0, a.source(t), P * 2, Math.max(0.01, (u - t) * 2), base, 0, P, h + over)
    g.restore()
  }
  const count = Math.ceil(flat / 4)
  for (let i = 0; i < count; i++) {
    const f = i / count,
      e = (i + 1) / count
    const z = (t) => flat * t + Math.sin(t * PI) * Math.min(flat * 0.05, 3.8) * (1 + light * 0.65)
    strip(start + flat * f, start + flat * e, A + z(f), z(e) - z(f), f, 0.74)
  }
  // 两根卷筒随卷径投下接触阴影，反射带随拉力偏移。
  g.save()
  g.beginPath()
  g.moveTo(base + 3, A)
  g.lineTo(W - base - 3, A)
  g.lineTo(W - base - 3 + bend, B + (tilt * P) / 2)
  g.lineTo(base + 3 + bend, B - (tilt * P) / 2)
  g.closePath()
  g.clip()
  const shade = (y, r, d, f) => {
    g.save()
    local(y, f)
    g.scale(1, d)
    const len = r * (1.15 + Math.abs(light) * 0.35)
    rect(
      g,
      base,
      0,
      P,
      len,
      gradient(g, 0, 0, 0, len, '#1c0b05c5', [0.15, '#26160b63'], [0.52, '#391b0d1c'], '#391b0d00'),
    )
    g.restore()
  }
  shade(A, rt, 1, 0)
  shade(B, rb, -1, 1)
  const u = mid + light * P * 0.3
  rect(
    g,
    0,
    A,
    W,
    flat,
    gradient(
      g,
      u - P * 0.35,
      0,
      u + P * 0.35,
      0,
      '#ffffff00',
      s.key === 'midnight' ? '#fff3cb12' : '#fff8d914',
      '#ffffff00',
    ),
  )
  g.restore()
  function roll(y, R, src, f) {
    const n = Math.ceil(R * 1.4)
    for (let i = 0; i < n; i++) {
      let u = (i * PI) / n,
        v = ((i + 1) * PI) / n
      strip(src + R * u, src + R * v, y - R * Math.cos(u), R * (Math.cos(u) - Math.cos(v)), f, 0.39)
    }
    g.save()
    local(y, f)
    const gloss = 0.34 + 0.055 * light + 0.022 * Math.sin(src / R)
    rect(
      g,
      base + 2,
      -R,
      P - 4,
      R * 2,
      gradient(
        g,
        0,
        -R,
        0,
        R,
        '#1c0e06c8',
        [0.078, '#42231362'],
        [0.21, '#ffffff08'],
        [gloss, `rgba(255,249,222,${s.sheen})`],
        [0.54, '#ffedbd01'],
        [0.78, '#40230d49'],
        [0.94, '#200f06a2'],
        '#140904ee',
      ),
    )
    line(g, base + 4, -R + 0.7, W - base - 4, -R + 0.7, '#fffad680', 0.8)
    line(g, base + 4, R - 0.44, W - base - 4, R - 0.44, '#221209af', 1.1)
    for (const side of [0, 1]) {
      g.save()
      if (side) {
        g.translate(W, 0)
        g.scale(-1, 1)
      }
      rect(
        g,
        base + 3,
        -R,
        7,
        R * 2,
        gradient(g, base + 3, 0, base + 10, 0, '#301d118c', '#fff6c932', '#ffffff00'),
      )
      for (let i = 0; i < 5; i++) {
        const k = -R + 2 + i * R * 0.38
        line(g, base + 2, k, base + 5, k + 0.38, '#fce8ae70', 0.62)
      }
      g.restore()
    }
    g.restore()
  }
  roll(top, rt, start - PI * rt, 0)
  roll(bot, rb, p, 1)
  binding(g, s, a.badge, mid, (top - rt + bot + rb) / 2, (bot + rb - top + rt) / 2, release, hand)
  return { H, top, bot, rt, rb, center: (top - rt + bot + rb) / 2 }
}
// 五、解析与宿主。只识别末尾连续的已知键；正文字段里的普通等号不参与拆分。
function parseScroll(input) {
  const a = String(input ?? '')
    .trim()
    .replace(/^【|】$/g, '')
    .split(/[｜|]/)
    .map((x) => x.trim())
  if (a[0] === '卷轴') a.shift()
  const skin = { labels: {} },
    keys = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副标题: 'subtitle' }
  let i = a.length
  while (i) {
    const m = /^(风格|徽章|抬头|印章|封条|副标题)\s*[=＝]\s*([\s\S]*)$/.exec(a[i - 1])
    if (!m) break
    const k = m[1],
      v = m[2].trim()
    if (k === '风格') skin.preset ??= v
    else if (k === '徽章') skin.emblem ??= v
    else skin.labels[keys[k]] ??= v
    i--
  }
  return { fields: [0, 1, 2].map((j) => (j < i ? a[j] : '')), skin }
}
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
function loadImage(src, signal) {
  return new Promise((done) => {
    if (!src || signal.aborted) return done(null)
    if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap)
      return done(src.width && src.height ? src : null)
    const local = typeof src === 'string'
    if (local && !isLocalImageUrl(src)) return done(null)
    if (!local && !(src instanceof HTMLImageElement)) return done(null)
    const img = local ? new Image() : src
    let closed = false
    const finish = (ok) => {
        if (closed) return
        closed = true
        img.removeEventListener('load', ready)
        img.removeEventListener('error', fail)
        signal.removeEventListener('abort', fail)
        done(ok && img.naturalWidth && img.naturalHeight ? img : null)
      },
      fail = () => finish(false),
      ready = () => {
        if (img.decode) img.decode().then(() => finish(true), fail)
        else finish(true)
      }
    img.addEventListener('load', ready)
    img.addEventListener('error', fail)
    signal.addEventListener('abort', fail, { once: true })
    if (local) img.src = src
    else if (img.complete) {
      if (img.naturalWidth) ready()
      else fail()
    }
  })
}
const css = `:host{display:block;min-width:0;width:100%;max-width:680px;margin-inline:auto;font:14px/1.5 system-ui,sans-serif;--fg:#433922;--dim:#655942;--hair:#82683e55;--accent:#754023;--bg:transparent;color:var(--fg)}:host([night]){--fg:#ebdfc6;--dim:#cabda5;--hair:#e0bf8666;--accent:#f3c789}:host([mode=quiet]){--bg:#24272a;--fg:#dfded7;--dim:#bfbdb1;--hair:#ddd4bf46;--accent:#dec59a}*{box-sizing:border-box}.object{position:relative;touch-action:pan-y;overflow:hidden;overflow-anchor:none;background:var(--bg);color:var(--fg);padding:4px 0 10px}.stage{position:relative;overflow:hidden;min-height:108px;touch-action:pan-y}canvas{display:block;width:100%;height:auto;pointer-events:none}.hit{position:absolute;appearance:none;background:none;border:0;border-radius:36px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;padding:0}.hit:active{cursor:grabbing}button:focus-visible,.object:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}button{font:inherit;color:inherit;cursor:pointer}button:disabled{opacity:.38;cursor:default}.keys{display:flex;gap:5px;align-items:center;justify-content:center;padding:4px 8px;flex-wrap:wrap}.keys button{border:1px solid var(--hair);background:transparent;color:var(--accent);min-height:38px;min-width:44px;border-radius:30px;padding:6px 13px;font-size:13px}.keys button:hover:not(:disabled){background:#b4975720}.hint{text-align:center;font-size:12px;color:var(--dim);margin:0 6px 6px;letter-spacing:.035em}.track{width:80%;margin:0 auto 9px;background:var(--hair);height:1px}.track i{display:block;height:1px;background:var(--accent)}.pct{font:12px ui-monospace,monospace;min-width:4ch;text-align:center;color:var(--dim)}.sr{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}.copy{font:17px/1.95 ${song};padding:1em 6%;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.copy h2{font-size:1.45em;line-height:1.5}.copy footer{text-align:right}.copy small{color:var(--dim)}:host([mode=stream]) .object{padding:0;background:transparent}:host([mode=stream]) .keys button{border-color:transparent;padding:4px 8px}:host([mode=stream]) .hint{margin-bottom:0}[hidden]{display:none!important}`
export function preparePlates({ skin }) {
  const tile = stock(resolveSkin(skin))
  return { tile, key: stocks.keys().next().value }
}
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  if (initialProps.prepared) {
    const { key, tile } = initialProps.prepared
    stocks.set(key, tile)
  }
  const host = document.createElement('div'),
    dom = host.attachShadow({ mode: 'open' })
  root.append(host)
  dom.innerHTML = '<style>' + css + '</style><section class="object" role="group" aria-label="互动卷轴"></section>'
  const box = dom.querySelector('section'),
    media = matchMedia('(prefers-reduced-motion: reduce)')
  let props = {},
    skin,
    fields,
    disposed = false,
    visible = false,
    w = 0,
    graph = null,
    art = null,
    b = null,
    ui = null,
    images = {},
    io,
    ro,
    watch,
    abortImages,
    raf = 0,
    then = 0,
    drag = null,
    request = false,
    dirty = true,
    slow = false,
    remember = { progress: 0, read: false }
  let p = 0,
    goal = 0,
    v = 0,
    unlock = 0,
    tieGoal = 0,
    tieV = 0,
    tilt = 0,
    hand = 0,
    twist = 0,
    read = false,
    preparing = false
  const stop = () => {
    frames.cancelAnimationFrame(raf)
    raf = 0
    then = 0
  }
  function article(plain) {
    const a = document.createElement('article')
    a.className = plain ? 'copy' : 'sr'
    a.setAttribute('aria-label', '卷轴原文')
    for (const [tag, t] of [
      ['small', skin.labels.header],
      ['h2', fields[0]],
      ['div', skin.labels.subtitle],
      ['p', fields[1]],
      ['footer', fields[2]],
      ['small', skin.labels.stamp],
    ])
      if (t) {
        let node = document.createElement(tag)
        node.textContent = t
        a.append(node)
      }
    return a
  }
  function snapshot() {
    return { progress: b ? clamp(p / b.L) : 0, read }
  }
  function restore(state) {
    read = !!state?.read
    let f = Number(state?.progress ?? (state?.open || read ? 1 : 0))
    f = Number.isFinite(f) ? clamp(f) : 0
    p = goal = f * b.L
    unlock = tieGoal = p > 0 ? 1 : 0
    v = tieV = tilt = twist = hand = 0
    preparing = request = false
    remember = snapshot()
  }
  function releaseDrag() {
    if (!drag) return
    let { el, id } = drag
    drag = null
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
  }
  function clear() {
    stop()
    releaseDrag()
    watch?.abort()
    watch = null
    abortImages?.abort()
    abortImages = null
    images = {}
    art?.dispose()
    art = null
    if (graph) free(graph.canvas)
    b = graph = ui = null
    box.replaceChildren()
    request = false
  }
  function setHot(el, y, h, width) {
    el.style.top = ((y - h / 2) / b.W) * w + 'px'
    el.style.height = (h / b.W) * w + 'px'
    el.style.left = ((1 - width) / 2) * 100 + '%'
    el.style.width = width * 100 + '%'
  }
  function paint() {
    if (!graph || !art) return
    const f = paintStage(graph, b, skin, art, p, unlock, tilt, hand, v)
    ui.stage.style.height = Math.ceil((f.H * w) / b.W) + 'px'
    const tied = p < 0.5 && unlock < 0.6,
      end = p >= b.L - 0.5,
      busy = !!drag || request
    ui.tie.hidden = !tied && drag?.el !== ui.tie
    ui.down.hidden = tied && drag?.el !== ui.down
    ui.up.hidden = tied && drag?.el !== ui.up
    setHot(ui.tie, f.center, Math.min(154, f.bot + f.rb - f.top + f.rt + 18), Math.min(0.65, 164 / b.W))
    setHot(ui.up, f.top, Math.max(48, 2 * f.rt), 0.92)
    setHot(ui.down, f.bot, Math.max(51, 2 * f.rb), 0.93)
    ui.hint.textContent = tied
      ? read
        ? '已读 · 再次解开绑绳'
        : '轻拉绳扣，或轻点启封'
      : end
        ? '已至卷尾 · 上推下轴回卷'
        : p < b.C - 1
          ? '向下拖动下轴展开'
          : '继续下拉送纸 · 上推回看'
    ui.forward.textContent = tied
      ? read
        ? '重新展开'
        : '解绳展开'
      : end
        ? '收起卷轴'
        : p < b.C - 1
          ? '展开'
          : '续读 ↓'
    ui.prev.disabled = ui.reset.disabled = tied && !busy
    const rate = Math.round((p / b.L) * 100)
    ui.pct.textContent = rate + '%'
    ui.fill.style.width = rate + '%'
    ui.down.setAttribute('aria-label', end ? '卷尾，点击收卷或上拖回看' : '下轴，拖动或点击继续展开')
    host.dataset.state = busy ? 'operating' : tied ? (read ? 'reopen' : 'initial') : end ? 'complete' : 'reading'
  }
  function announce() {
    ui.live.textContent = ui.hint.textContent + '，展开 ' + Math.round((100 * p) / b.L) + '%'
  }
  function settle() {
    stop()
    p = goal
    unlock = tieGoal
    v = tieV = tilt = twist = hand = 0
    preparing = false
    const send = request
    request = false
    if (send && p === b.L) read = true
    const next = snapshot(),
      changed = next.read !== remember.read || Math.abs(next.progress - remember.progress) > 1e-8
    remember = next
    paint()
    announce()
    if (send && changed && typeof props.onStateChange === 'function')
      props.onStateChange({ ...props.state, ...next, open: p > 0, complete: p === b.L })
  }
  function queue() {
    if (!raf && visible && !disposed && graph) raf = frames.requestAnimationFrame(frame)
  }
  function frame(now) {
    raf = 0
    if (!visible || !b) return
    const dt = Math.min(0.035, then ? (now - then) * 0.001 : 0.016)
    then = now
    if (slow) {
      if (!drag) {
        settle()
        return
      }
      p = goal
      unlock = tieGoal
      v = tilt = 0
      paint()
      return
    }
    // 弹簧采用小步长积分；解扣先于出纸，收紧发生在纸带归零之后。
    for (let i = 0; i < 4; i++) {
      let h = dt / 4
      const target = goal === 0 && p > 2 ? 1 : tieGoal
      tieV += ((target - unlock) * 295 - 30 * tieV) * h
      unlock = clamp(unlock + tieV * h)
      if (preparing && unlock > 0.8) preparing = false
      const to = preparing ? 0 : goal,
        stiff = drag ? 540 : 158
      v += ((to - p) * stiff - (drag ? 43 : 23) * v) * h
      p = clamp(p + v * h, 0, b.L)
      tilt += ((drag ? twist : 0) - tilt) * h * 13
      if (!drag) hand *= 1 - 12 * h
    }
    if (
      !drag &&
      Math.abs(goal - p) < 0.12 &&
      Math.abs(v) < 1.6 &&
      Math.abs(unlock - tieGoal) < 0.006 &&
      Math.abs(tilt) < 0.00025 &&
      Math.abs(hand) < 0.25
    ) {
      settle()
      return
    }
    paint()
    if (
      !drag ||
      Math.abs(goal - p) > 0.06 ||
      Math.abs(v) > 1 ||
      Math.abs(unlock - tieGoal) > 0.005 ||
      Math.abs(tilt - twist) > 0.0002
    )
      queue()
    else then = 0
  }
  function moveTo(dest) {
    if (!b) return
    releaseDrag()
    preparing = unlock < 0.4 && dest > 0
    goal = clamp(dest, 0, b.L)
    tieGoal = goal > 0 ? 1 : 0
    request = true
    twist = 0
    if (slow) settle()
    else queue()
  }
  function action(kind) {
    if (!b) return
    let from = request ? goal : p
    if (kind === 'reset') moveTo(0)
    else if (kind === 'end') moveTo(b.L)
    else if (kind === 'prev') moveTo(turn(from, b.L, b.C, -1))
    else if (kind === 'toggle' && from >= b.L - 0.5) moveTo(0)
    else moveTo(turn(from, b.L, b.C, 1))
  }
  function bind() {
    watch = new AbortController()
    const listen = (obj, event, fn) => obj.addEventListener(event, fn, { signal: watch.signal })
    listen(box, 'keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const key = {
        Escape: 'reset',
        Home: 'reset',
        End: 'end',
        ArrowDown: 'next',
        ArrowRight: 'next',
        ArrowUp: 'prev',
        ArrowLeft: 'prev',
        PageDown: 'next',
        PageUp: 'prev',
      }[e.key]
      if (key) {
        e.preventDefault()
        action(key)
      } else if ((e.key === 'Enter' || e.key === ' ') && e.target === box) {
        e.preventDefault()
        if (!e.repeat) action('toggle')
      }
    })
    for (const [el, kind] of [
      [ui.prev, 'prev'],
      [ui.forward, 'toggle'],
      [ui.reset, 'reset'],
    ])
      listen(el, 'click', () => action(kind))
    for (const [el, kind] of [
      [ui.tie, 'tie'],
      [ui.down, 'down'],
      [ui.up, 'up'],
    ]) {
      const quick = () => action(kind === 'up' ? 'prev' : 'toggle')
      let ignoreUntil = 0
      listen(el, 'click', (e) => {
        if (e.detail === 0 || performance.now() > ignoreUntil) quick()
      })
      listen(el, 'pointerdown', (e) => {
        if (drag || e.button !== 0 || !e.isPrimary) return
        e.preventDefault()
        box.focus({ preventScroll: true })
        el.setPointerCapture(e.pointerId)
        drag = {
          el,
          id: e.pointerId,
          kind,
          x: e.clientX,
          y: e.clientY,
          base: p,
          at: performance.now(),
          last: e.clientY,
          speed: 0,
          moved: false,
          dist: 0,
        }
        goal = p
        tieGoal = unlock
        request = preparing = false
        v = tieV = 0
        queue()
      })
      listen(el, 'pointermove', (e) => {
        const d = drag
        if (!d || d.id !== e.pointerId || d.el !== el) return
        e.preventDefault()
        const factor = b.W / w,
          x = (e.clientX - d.x) * factor,
          y = (e.clientY - d.y) * factor,
          t = performance.now(),
          dist = Math.hypot(x, y)
        if (!d.moved && dist < 5) return
        d.moved = true
        d.dist = dist
        d.speed = 0.44 * d.speed + (0.56 * (e.clientY - d.last) * factor * 1000) / Math.max(10, t - d.at)
        d.at = t
        d.last = e.clientY
        hand = clamp(x, -104, 104)
        twist = clamp(
          x * 0.00029 + ((d.x - el.getBoundingClientRect().left) / w - 0.45) * y * 0.0004,
          -0.026,
          0.026,
        )
        if (kind === 'tie') {
          tieGoal = clamp(dist / 56)
          goal = clamp(y - 54, 0, b.L)
        } else {
          goal = clamp(d.base + y, 0, b.L)
          tieGoal = 1
        }
        queue()
      })
      function end(e, cancel) {
        const d = drag
        if (!d || d.el !== el || d.id !== e.pointerId) return
        ignoreUntil = performance.now() + 650
        releaseDrag()
        if (cancel) {
          request = false
          goal = remember.progress * b.L
          tieGoal = goal ? 1 : 0
          twist = 0
          if (slow) settle()
          else queue()
          return
        }
        if (!d.moved) {
          quick()
          return
        }
        if (kind === 'tie') {
          moveTo(d.dist < 27 ? 0 : Math.max(goal, goal < 64 ? b.C : 0))
          return
        }
        let next = goal + (slow || performance.now() - d.at > 95 ? 0 : clamp(d.speed * 0.078, -96, 96))
        if (next < 36) next = 0
        else if (next > b.L - 26) next = b.L
        else if (Math.abs(next - b.C) < 23) next = b.C
        moveTo(next)
      }
      listen(el, 'pointerup', (e) => end(e, false))
      listen(el, 'pointercancel', (e) => end(e, true))
      listen(el, 'lostpointercapture', (e) => end(e, true))
    }
  }
  function build() {
    if (disposed || props.plain || !visible || !w) return
    clear()
    dirty = false
    const W = clamp(Math.round(w), 360, 610)
    b = layout(skin, fields, W)
    if (props.artwork) {
      images.landscape = props.artwork
      b.L += Math.round(b.P * 0.23)
    }
    restore(remember)
    graph = surface(W, b.C + 255, clamp(((window.devicePixelRatio || 1) * w) / W, 1.4, 2.5))
    graph.canvas.setAttribute('aria-hidden', 'true')
    box.tabIndex = 0
    box.setAttribute('aria-describedby', 'instructions')
    box.innerHTML =
      '<div class="stage"><button class="hit up" aria-label="上轴，点击回看"></button><button class="hit down" aria-label="下轴，拖动展开"></button><button class="hit tie" aria-label="拉开绳扣或点击展开"></button></div><div class="hint"></div><div class="track" aria-hidden="true"><i></i></div><div class="keys"><button class="prev" aria-label="往前回看">↑ 回看</button><span class="pct"></span><button class="forward"></button><button class="reset" aria-label="复原并系绳">复原</button></div><div id="instructions" class="sr">按回车或空格展开，方向键前后送纸，End 到卷尾，Escape 收卷。可在绳扣和双轴上拖动。</div><div class="live sr" role="status" aria-live="polite"></div>'
    ui = {}
    for (let k of ['stage', 'tie', 'up', 'down', 'prev', 'reset', 'forward', 'hint', 'pct', 'live'])
      ui[k] = box.querySelector('.' + k)
    ui.fill = box.querySelector('i')
    ui.stage.prepend(graph.canvas)
    box.append(article(false))
    art = plates(b, skin, images)
    bind()
    paint()
    announce()
    const slots = ['paper', 'body', 'emblem']
    if (slots.some((k) => props.textures?.[k])) {
      const ctrl = (abortImages = new AbortController())
      Promise.all(slots.map((k) => loadImage(props.textures?.[k], ctrl.signal))).then((arr) => {
        if (ctrl.signal.aborted || disposed) return
        slots.forEach((key, i) => (images[key] = arr[i]))
        art.dispose()
        art = plates(b, skin, images)
        paint()
      })
    }
  }
  function resize() {
    if (disposed || props.plain) return
    let nw = Math.min(680, Math.round(host.getBoundingClientRect().width))
    if (!nw) return
    if (w !== nw) {
      w = nw
      dirty = true
    }
    if (dirty && visible) build()
  }
  function show() {
    if (disposed) return
    visible = true
    if (!props.plain) {
      resize()
      if (!dirty && graph && request) queue()
    }
  }
  function motion() {
    slow = !!props.reducedMotion || media.matches
    if (slow && request && b && !drag) settle()
  }
  function update(next = {}) {
    if (disposed) return
    const previous = fields
    props = { ...props, ...next }
    skin = resolveSkin(props.skin)
    fields = [0, 1, 2].map((i) => String(props.fields?.[i] ?? '').trim())
    const changed = !previous || fields.some((v, i) => v !== previous[i])
    if (own(next, 'state')) remember = { ...next.state }
    else if (changed) remember = { progress: 0, read: false }
    host.toggleAttribute('night', !!props.dark)
    host.setAttribute('mode', ['quiet', 'stream'].includes(props.mode) ? props.mode : 'book')
    slow = !!props.reducedMotion || media.matches
    if (props.plain) {
      clear()
      box.removeAttribute('tabindex')
      box.removeAttribute('aria-describedby')
      box.append(article(true))
      host.dataset.state = 'plain'
      dirty = true
      return
    }
    if (!changed && graph && !own(next, 'skin') && !own(next, 'textures') && !own(next, 'plain')) {
      if (own(next, 'state')) {
        stop()
        releaseDrag()
        restore(remember)
        paint()
        announce()
      }
      motion()
      return
    }
    dirty = true
    if (!visible) {
      clear()
      box.style.minHeight = '155px'
    } else {
      box.style.minHeight = ''
      resize()
    }
  }
  const onMedia = () => motion()
  media.addEventListener('change', onMedia)
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(resize)
    ro.observe(host)
  } else window.addEventListener('resize', resize)
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(
      (entries) => {
        if (disposed) return
        for (const entry of entries) {
          if (entry.isIntersecting) {
            box.style.minHeight = ''
            show()
          } else {
            visible = false
            stop()
            if (drag) {
              releaseDrag()
              if (b) restore(remember)
              if (graph) paint()
            }
          }
        }
      },
      { rootMargin: '100px' },
    )
    io.observe(host)
  } else visible = true
  update(initialProps)
  return {
    update,
    dispose() {
      if (disposed) return
      disposed = true
      io?.disconnect()
      ro?.disconnect()
      window.removeEventListener('resize', resize)
      media.removeEventListener('change', onMedia)
      clear()
      host.remove()
      props = {}
      fields = skin = null
    },
  }
}
