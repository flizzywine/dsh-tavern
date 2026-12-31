// universal-pocket-watch.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

const { sin, cos, PI, min, max, abs, sqrt, floor } = Math,
  TAU = 2 * PI,
  F = 1460,
  STOP = 2.96,
  POP = 0.205,
  clamp = (x, l, h) => min(h, max(l, x)),
  serif = 'Georgia,"Songti SC","Noto Serif CJK SC",serif',
  sans = 'system-ui,"PingFang SC",sans-serif'
const names = ['古旧黄铜', '拉丝冷银', '哑光黑铁', '鎏金珐琅', '温润青玉镶嵌'],
  badges = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none'],
  slots = ['body', 'face', 'emblem']
function parse(line) {
  const m = String(line).match(/【\s*怀表\s*[｜|]([^】]*)】/)
  if (!m) return null
  let fields = [],
    skin = { labels: {} }
  for (let t of m[1].split(/[｜|]/)) {
    let p = t.trim().match(/^(风格|抬头|印章|封条|副题|徽章)\s*[=＝]([\s\S]*)$/)
    if (!p) fields.push(t.trim())
    else {
      let [, k, v] = p
      v = v.trim()
      if (k === '风格') skin.preset = v
      else if (k === '徽章') skin.emblem = v
      else skin.labels[{ 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副题: 'subtitle' }[k]] = v
    }
  }
  return { fields: fields.slice(0, 4), skin }
}
function seconds(s) {
  let m = String(s)
    .trim()
    .match(/^(\d{1,2})[:：]([0-5]\d)(?:[:：]([0-5]\d))?$/)
  return m && +m[1] < 24 ? +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0) : null
}
function resolve(s) {
  let n = String(s || '').toLowerCase()
  if (/玉|翠|jade/.test(n)) return 4
  if (/珐|琅|鎏|金|gold|enamel/.test(n)) return 3
  if (/黑|铁|炭|iron|black/.test(n)) return 2
  if (/银|鋼|钢|极简|现代|silver|steel/.test(n)) return 1
  return 0
}
function story(p) {
  let [name = '', time = '', note = '', sign = ''] = (p.fields || []).map((x) => String(x ?? '').trim()),
    s = p.skin || {},
    k = resolve(s.preset)
  let labels = {
    header: 'MÉCANIQUE',
    stamp: '17 RUBIS',
    seal: 'N°  01',
    subtitle: 'REMONTAGE MANUEL',
    ...s.labels,
  }
  for (let v in labels) labels[v] = String(labels[v] ?? '').trim()
  return { artwork: p.artwork, name, time, note, sign, k, labels, badge: badges.includes(s.emblem) ? s.emblem : 'compass' }
}
function local() {
  let d = new Date()
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000
}
function stamp(t) {
  return [floor(t / 3600) % 24, floor(t / 60) % 60, floor(t) % 60].map((x) => String(x).padStart(2, '0')).join(':')
}
/* ═════ 二、SurfaceSkin：离屏车削、压花、分材质纹理与文字版 ═════ */
// 暗部、氧化、主体、亮面、反光、珐琅心、盘边、字色、烤蓝、秒针、嵌件
const palettes = [
  [
    '#24150c',
    '#674021',
    '#af7539',
    '#edc681',
    '#fff8d1',
    '#fffcf0',
    '#d6bea0',
    '#362818',
    '#123f73',
    '#a03b24',
    '#8b5324',
  ],
  [
    '#101a23',
    '#4e5b65',
    '#9da9ae',
    '#dce4e6',
    '#ffffff',
    '#f8faf8',
    '#c0cbd1',
    '#213342',
    '#154572',
    '#bb522c',
    '#728695',
  ],
  [
    '#06090c',
    '#1a2025',
    '#394149',
    '#7a858a',
    '#dae2dc',
    '#323b42',
    '#11161c',
    '#e3dac3',
    '#87b8db',
    '#ff9c4d',
    '#222b30',
  ],
  [
    '#2a1604',
    '#97510d',
    '#daa532',
    '#ffdb7c',
    '#fffad1',
    '#fdf4df',
    '#e0d6b1',
    '#142843',
    '#173b78',
    '#ab3025',
    '#102e55',
  ],
  [
    '#122d25',
    '#526a4a',
    '#b49758',
    '#eaca87',
    '#fff8d9',
    '#edf6e4',
    '#aecab7',
    '#173e37',
    '#15536b',
    '#aa4e30',
    '#4d9079',
  ],
]
function canvas(w, h = w) {
  const b = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  b.width = w
  b.height = h
  return b
}
function ctx(b) {
  let g = b.getContext('2d')
  if (!g) throw Error('Canvas 2D 不可用')
  return g
}
function free(b) {
  if (b?.close) return b.close()
  if (b) b.width = b.height = 0
}
function rand(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
}
function grain(k, x, y, n) {
  let r = sqrt(x * x + y * y)
  if (k === 0) return 15 * sin(r * 0.93) + n * 55 + 8 * sin(x * 0.032 + y * 0.06)
  if (k === 1) return 25 * sin(y * 2.15 + sin(x * 0.02)) + n * 39
  if (k === 2) return 33 * sin(x * 0.58) * sin(y * 0.58) + n * 52
  if (k === 3) return 12 * sin(r * 0.52 + sin(12 * Math.atan2(y, x)) * 2) + n * 20
  let h = sin(0.027 * x + 0.018 * y + 2 * sin(y * 0.021) + 0.65 * sin(0.055 * x - 0.03 * y))
  return 30 * h + 42 * Math.pow(abs(h), 18) + n * 16
}
// 共享只读微纹理；最后一个画布实例卸载时释放
const cache = new Map()
let clients = 0
function leave() {
  if (--clients === 0) {
    cache.forEach(free)
    cache.clear()
  }
}
function texture(k) {
  if (cache.has(k)) return cache.get(k)
  let b = canvas(800),
    g = ctx(b),
    im = g.createImageData(800, 800),
    a = im.data,
    rng = rand(17 + k)
  for (let y = 0, j = 0; y < 800; y++)
    for (let x = 0; x < 800; x++, j += 4) {
      let f = grain(k, x - 400, y - 400, rng() - 0.5)
      a[j] = a[j + 1] = a[j + 2] = f > 0 ? 255 : 0
      a[j + 3] = abs(f) * (k === 4 ? 1.22 : 0.88)
    }
  g.putImageData(im, 0, 0)
  g.translate(400, 400)
  if (k === 0) {
    for (let i = 0; i < 560; i++) {
      let t = rng() * TAU,
        d = 80 + 310 * rng(),
        x = cos(t) * d,
        y = sin(t) * d
      g.fillStyle = i % 3 ? 'rgba(26,62,45,.11)' : 'rgba(46,15,5,.16)'
      for (let j = 0; j < 16; j++) g.fillRect(x + 18 * rng(), y + 12 * rng(), rng() * 4, rng() * 3)
    }
  }
  if (k === 1) {
    for (let i = 0; i < 3100; i++) {
      g.fillStyle = i % 2 ? '#ffffff20' : '#14202c18'
      g.fillRect(rng() * 960 - 540, rng() * 800 - 400, 90 * rng() + 2, rng() + 0.25)
    }
  }
  if (k === 4) {
    for (let i = 0; i < 46; i++) {
      g.beginPath()
      let x = rng() * 800 - 400
      g.moveTo(x, -400)
      for (let y = -400; y < 400; y += 6) {
        x += rng() * 9 - 7
        g.lineTo(x, y)
      }
      g.lineWidth = 0.3 + rng() * 1.4
      g.strokeStyle = '#e3ffdc38'
      g.stroke()
    }
  }
  for (let i = 0; i < (k === 0 ? 680 : 145); i++) {
    let x = rng() * 800 - 400,
      y = rng() * 800 - 400,
      t = rng() * TAU,
      l = rng() ** 3 * 52
    line(g, x, y, x + l * cos(t), y + l * sin(t), i % 2 ? '#fffade49' : '#29170b45', rng() + 0.22)
  }
  cache.set(k, b)
  return b
}
function grad(f, stops) {
  stops.forEach((p, i) =>
    Array.isArray(p) ? f.addColorStop(p[0], p[1]) : f.addColorStop(i / (stops.length - 1), p),
  )
  return f
}
function linear(g, x, y, X, Y, ...s) {
  return grad(g.createLinearGradient(x, y, X, Y), s)
}
function radial(g, x, y, r, ...s) {
  return grad(g.createRadialGradient(x, y, 0, x, y, r), s)
}
function metal(g, p, angle = -0.58) {
  let cs = [
    p[1],
    p[3],
    p[4],
    p[2],
    p[1],
    p[0],
    p[2],
    p[3],
    p[4],
    p[2],
    p[1],
    p[2],
    p[4],
    p[3],
    p[1],
    p[0],
    p[2],
    p[3],
    p[1],
  ]
  return grad(
    g.createConicGradient ? g.createConicGradient(angle, 0, 0) : g.createLinearGradient(-165, -110, 165, 110),
    cs,
  )
}
function circle(g, r, x = 0, y = 0) {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
}
function disk(g, r, col, x = 0, y = 0) {
  circle(g, r, x, y)
  g.fillStyle = col
  g.fill()
}
function ring(g, r, col, w = 1, x = 0, y = 0) {
  circle(g, r, x, y)
  g.strokeStyle = col
  g.lineWidth = w
  g.stroke()
}
function line(g, x, y, X, Y, col, w = 1) {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(X, Y)
  g.strokeStyle = col
  g.lineWidth = w
  g.stroke()
}
function poly(g, pts, c) {
  g.beginPath()
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
  g.closePath()
  g.fillStyle = c
  g.fill()
}
function clip(g, r, fn) {
  g.save()
  circle(g, r)
  g.clip()
  fn()
  g.restore()
}
function fade(g, a, fn) {
  g.save()
  g.globalAlpha *= a
  fn()
  g.restore()
}
function rim(g, p, r, w) {
  let f = metal(g, p),
    rev = metal(g, p, 1.3)
  ring(g, r - w * 0.5, p[0], w)
  ring(g, r - w * 0.48, f, w * 0.84)
  ring(g, r - w * 0.15, rev, w * 0.19)
  ring(g, r - w * 0.29, p[4], 0.58)
  ring(g, r - w * 0.79, rev, w * 0.23)
  ring(g, r - w * 0.93, p[0], 0.78)
}
function pearls(g, p, r, n, size) {
  let f = metal(g, p)
  for (let i = 0; i < n; i++) {
    let t = (i * TAU) / n,
      x = cos(t) * r,
      y = sin(t) * r
    disk(g, size, p[0], x + 0.36, y + 0.5)
    disk(g, size * 0.9, f, x, y)
    disk(g, size * 0.35, p[4], x - size * 0.28, y - size * 0.35)
  }
}
function cover(g, im, r, alpha = 1) {
  if (!im) return false
  let w = im.naturalWidth || im.width,
    h = im.naturalHeight || im.height,
    z = min(w, h)
  if (!z) return false
  g.save()
  try {
    circle(g, r)
    g.clip()
    g.globalAlpha *= alpha
    g.drawImage(im, (w - z) / 2, (h - z) / 2, z, z, -r, -r, 2 * r, 2 * r)
    return true
  } catch (e) {
    return false
  } finally {
    g.restore()
  }
}
function font(g, size, f = serif) {
  g.font = size + 'px ' + f
  g.textAlign = 'center'
  g.textBaseline = 'middle'
}
function label(g, t, y, size, w, c, f = serif) {
  if (!t) return
  font(g, size, f)
  let a = g.measureText(t).width
  if (a > w) font(g, max(8, (size * w) / a), f)
  g.fillStyle = c
  g.fillText(t, 0, y, w)
}
function arcLabel(g, t, r, sz, c, bottom = false) {
  if (!t) return
  let chars = Array.from(t),
    dir = bottom ? -1 : 1
  font(g, sz)
  let widths = chars.map((v) => g.measureText(v).width + sz * 0.18),
    total = widths.reduce((a, b) => a + b, 0),
    scale = min(1, (2.22 * r) / total)
  g.save()
  g.rotate((bottom ? PI : 0) - (dir * total * scale) / (2 * r))
  g.fillStyle = c
  chars.forEach((v, i) => {
    let dt = (dir * widths[i] * scale) / (2 * r)
    g.rotate(dt)
    g.save()
    g.translate(0, -r)
    if (bottom) g.rotate(PI)
    g.scale(scale, scale)
    g.fillText(v, 0, 0)
    g.restore()
    g.rotate(dt)
  })
  g.restore()
}
// 按实际宽度换行，保留英文单词；超长词拆分。完整文字在下方语义展开区。
function inscription(g, text, top, width, height, color) {
  if (!text) return false
  let rows = [],
    over = false,
    size = 23
  const chunks = text.match(/[A-Za-z0-9'’.-]+|[^\S\n]+|\n|./gu) || []
  for (size = 23; size >= 13; size--) {
    font(g, size)
    let row = '',
      limit = max(1, floor(height / (size * 1.38)))
    rows = []
    const put = (s) => {
      if (row && g.measureText(row + s).width > width) {
        rows.push(row.trim())
        row = ''
      }
      row += s
    }
    for (let word of chunks) {
      if (word === '\n') {
        rows.push(row.trim())
        row = ''
      } else if (g.measureText(word).width > width) {
        for (let v of word) {
          put(v)
          if (rows.length > limit) break
        }
      } else put(word)
      if (rows.length > limit) break
    }
    if (row.trim()) rows.push(row.trim())
    over = rows.length > limit
    if (!over || size === 13) {
      rows = rows.slice(0, limit)
      if (over) {
        let tail = Array.from(rows.pop() || '')
        while (tail.length && g.measureText(tail.join('') + '…').width > width) tail.pop()
        rows.push(tail.join('') + '…')
      }
      break
    }
  }
  let lh = size * 1.38
  rows.forEach((s, i) => {
    let y = top + height / 2 + (i - (rows.length - 1) / 2) * lh
    label(g, s, y + 0.85, size, width, '#ffffff8c')
    label(g, s, y, size, width, color)
  })
  return over
}
// 矢量印记与照片是不同的入口
function motif(g, id, r, col) {
  if (id === 'none') return
  g.save()
  g.scale(r / 50, r / 50)
  g.strokeStyle = g.fillStyle = col
  g.lineWidth = 2.7
  g.lineJoin = 'round'
  g.lineCap = 'round'
  const path = (s) => g.stroke(new Path2D(s))
  if (id === 'compass' || id === 'star') {
    let n = id === 'compass' ? 8 : 5
    if (n === 8) {
      ring(g, 34, col, 1.4)
      ring(g, 38, col, 0.75)
    }
    for (let i = 0; i < n; i++) {
      let h = n === 8 && i % 2 ? 29 : 48,
        b = n === 8 ? 7 : 12
      poly(
        g,
        [
          [0, -h],
          [-b, -7],
          [0, 0],
        ],
        col,
      )
      path('M0 0 L' + b + ' -7 L0 -' + h)
      g.rotate(TAU / n)
    }
    disk(g, 4, col)
  } else if (id === 'anchor') {
    ring(g, 7, col, 4, 0, -36)
    path('M0 -28V40 M-18 -18H18 M-39 5 Q-32 33 0 40 Q32 33 39 5 M-44 21L-39 4L-24 14 M44 21L39 4L24 14')
  } else if (id === 'wing') {
    for (let i = 0; i < 2; i++) {
      path(
        'M-1 26C-23 31 -43 4 -49 -29 Q-33 -18 -14 -16 Q-2 -14 -1 4Z M-5 13Q-26 6 -40 -14 M-4 20Q-19 18 -30 6 M-5 3L-32 -12',
      )
      g.scale(-1, 1)
    }
  } else if (id === 'crown') {
    path('M-35 18 L-43 -24 L-18 -4 L0 -35 L18 -4 L43 -24 L35 18Z M-34 26H34 M-31 32H31 M-20 6H20')
    for (let x of [-43, 0, 43]) disk(g, 4, col, x, x ? -27 : -39)
  } else if (id === 'gear') {
    ring(g, 31, col, 9)
    ring(g, 9, col, 5)
    for (let i = 0; i < 12; i++) {
      g.fillRect(-5, -44, 10, 11)
      if (i % 2 === 0) g.fillRect(-3, -31, 6, 21)
      g.rotate(PI / 6)
    }
  } else if (id === 'seal') {
    ring(g, 40, col, 2)
    for (let i = 0; i < 6; i++) {
      g.beginPath()
      g.ellipse(0, -15, 8, 19, 0, 0, TAU)
      g.stroke()
      g.rotate(PI / 3)
    }
  } else {
    path(
      'M0 -43 Q15 -32 36 -32 L33 3 Q29 29 0 45 Q-29 29 -33 3 L-36 -32 Q-15 -32 0 -43 Z M0 -35V36 M-29 -9H29 M-23 -22L-11 -14 M23 -22L11 -14 M-21 2L-8 17 M21 2L8 17',
    )
  }
  g.restore()
}
function pressMark(g, id, r, p) {
  g.save()
  g.translate(0.8, 1.25)
  motif(g, id, r, p[0])
  g.translate(-1, -1.9)
  motif(g, id, r, p[4])
  g.translate(0.2, 0.65)
  motif(g, id, r, metal(g, p))
  g.restore()
}
function surface(g, p, k) {
  let base =
    k === 3 ? ['#183e72', '#0a2042', '#041324'] : k === 4 ? ['#cfe9c9', '#59947d', '#143f37'] : [p[3], p[2], p[1]]
  disk(g, 200, radial(g, -57, -84, 288, ...base))
  fade(g, k === 2 ? 0.21 : k > 2 ? 0.15 : 0.47, () => disk(g, 200, metal(g, p)))
  clip(g, 200, () => g.drawImage(texture(k), -200, -200, 400, 400))
}
function engineTurn(g, p, k) {
  g.save()
  let bright = k === 4 ? '#eeffde' : p[4],
    dark = p[0]
  if (k === 1) {
    for (let i = 0; i < 144; i++) {
      line(g, 0, -158, 0, -74, i % 6 ? dark : bright, i % 6 ? 0.26 : 0.85)
      g.rotate(TAU / 144)
    }
  } else if (k === 2) {
    clip(g, 164, () => {
      for (let j = -170; j < 180; j += 12)
        for (let i = -170; i < 180; i += 12) {
          poly(
            g,
            [
              [i, j],
              [i + 6, j + 6],
              [i + 12, j],
              [i + 6, j - 6],
            ],
            '#00000056',
          )
          line(g, i, j, i + 6, j - 6, '#d1d6d556', 0.67)
          line(g, i + 6, j - 6, i + 12, j, '#00000088', 0.7)
        }
    })
  } else {
    let count = k === 4 ? 12 : k === 3 ? 24 : 72
    for (let i = 0; i < count; i++) {
      g.rotate(TAU / count)
      for (let j = 0; j < (k === 4 ? 2 : 3); j++) {
        g.beginPath()
        g.moveTo(0, -63 - j * 2)
        g.bezierCurveTo(-25 - j * 3, -88, -54, -134, 0, -161 + j * 3)
        g.bezierCurveTo(54, -134, 25 + j * 3, -88, 0, -63 - j * 2)
        g.strokeStyle = j === 0 ? dark : bright
        g.lineWidth = j === 0 ? 1.6 : 0.64
        g.stroke()
      }
    }
    if (k !== 4) {
      for (let j = 0; j < 20; j++) {
        g.beginPath()
        for (let i = 0; i <= 960; i++) {
          let a = (TAU * i) / 960,
            r = 107 + 1.45 * j + 21 * cos(18 * a + j * 0.17)
          g.lineTo(r * cos(a), r * sin(a))
        }
        g.strokeStyle = j % 2 ? bright : dark
        g.lineWidth = 0.46
        g.stroke()
      }
    }
  }
  g.restore()
}
function shell(g, m, im) {
  if (m.artwork) {
    disk(g, 199, palettes[m.k][0])
    clip(g, 198, () => g.drawImage(m.artwork.lid, -201, -201, 405, 405))
    return
  }
  let { k, badge, labels } = m,
    p = palettes[k]
  surface(g, p, k)
  let photo = cover(g, im, 164, 0.94)
  fade(g, photo ? 0.11 : k === 4 ? 0.31 : 0.55, () => engineTurn(g, p, k))
  fade(g, 0.28, () => {
    for (let i = 0; i < 28; i++) ring(g, 165 + i * 0.87, i % 2 ? p[0] : p[4], 0.47)
  })
  rim(g, p, 200, 11)
  rim(g, p, 187, 5)
  rim(g, p, 168, 4)
  if (k !== 1) pearls(g, p, 176, 156, 2.07)
  else {
    for (let i = 0; i < 120; i++) {
      line(g, 0, -180, 0, -172, i % 5 ? p[1] : p[4], 1)
      g.rotate(TAU / 120)
    }
  }
  if (!photo || badge !== 'none') {
    disk(g, 71, metal(g, p))
    disk(g, 65, k >= 3 ? p[10] : linear(g, -46, -57, 44, 70, p[1], p[2], p[3], p[2], p[1]))
    clip(g, 65, () => g.drawImage(texture(k), -110, -110, 220, 220))
    rim(g, p, 73, 7)
    ring(g, 60, p[4], 0.7)
    ring(g, 59, p[0], 0.8)
    if (badge !== 'none') pressMark(g, badge, 48, p)
    else {
      for (let i = 1; i <= 22; i++) ring(g, i * 2.46, metal(g, p), 0.58)
    }
  }
  for (let i = 0; i < 4; i++) {
    if (k !== 1) {
      disk(g, 6, metal(g, p), 0, -154)
      disk(g, 3.7, p[0], 0, -154)
      disk(g, 2.25, p[3], -0.7, -155)
    }
    g.rotate(PI / 2)
  }
  if (labels.seal) {
    g.save()
    g.translate(0, 103)
    g.scale(1, 0.32)
    disk(g, 55, p[0])
    disk(g, 53, metal(g, p))
    disk(g, 49, linear(g, 0, -45, 0, 44, p[3], p[2], p[3]))
    g.restore()
    label(g, labels.seal, 103, 13, 79, p[0])
  }
  disk(g, 199, radial(g, 0, 0, 200, [0, '#fffcdc00'], [0.77, '#fffcdc00'], [0.93, '#21100826'], [1, '#00000052']))
}
function inner(g, m, im) {
  let { k, badge, labels, note, sign } = m,
    p = palettes[k]
  surface(g, p, k)
  rim(g, p, 200, 10)
  rim(g, p, 185, 7)
  disk(g, 176, radial(g, -68, -84, 260, p[3], p[2], p[1]))
  clip(g, 176, () => fade(g, 0.6, () => g.drawImage(texture(k), -180, -180, 360, 360)))
  arcLabel(g, labels.header, 158, 14, p[0])
  arcLabel(g, labels.seal, 157, 12, p[0], true)
  rim(g, p, 145, 7)
  disk(g, 137, radial(g, -27, -84, 244, '#fffdf1', k === 4 ? '#dce9d7' : k === 1 ? '#dae1e3' : '#e8d6ae', p[2]))
  ring(g, 130, '#78552c80', 0.9)
  ring(g, 126, '#88754a68', 0.5)
  let has = note || sign,
    top = -73
  if (im) {
    let r = has ? 52 : 121
    g.save()
    g.translate(0, has ? -56 : 0)
    if (cover(g, im, r)) {
      rim(g, p, r + 3, 5)
      top = 9
    } else im = null
    g.restore()
  }
  if (!im && badge !== 'none') {
    g.save()
    g.translate(0, has ? -86 : 0)
    motif(g, badge, has ? 24 : 80, '#755832')
    g.restore()
    top = -52
  } else if (!im) top = -85
  let over = inscription(g, note, top, 190, (sign ? 57 : 78) - top, '#362b1f')
  if (sign) {
    line(g, -23, 65, 23, 65, '#8d7044', 0.9)
    label(g, sign, 86, 16, 151, '#513e27')
  }
  return over
}
const roman = 'XII I II III IV V VI VII VIII IX X XI'.split(' ')
const dialScale = 0.91
function dial(g, m, im) {
  let { k, labels } = m,
    p = palettes[k],
    ink = p[7],
    dark = k === 2
  if (m.artwork) {
    // 珐琅盘的内圈比原版小，刻度和三根指针使用同一比例。
    disk(g, 199, p[0])
    clip(g, 198, () => g.drawImage(m.artwork.dial, -202, -201, 409, 407))
    g.scale(dialScale, dialScale)
  } else {
    disk(g, 199, p[0])
    rim(g, p, 198, 14)
    pearls(g, p, 181, 144, 1.9)
    rim(g, p, 178, 7)
    disk(g, 171, radial(g, -52, -92, 267, p[5], p[5], p[6]))
    cover(g, im, 170, 0.58)
    if (im) fade(g, 0.42, () => disk(g, 170, p[5]))
    fade(g, 0.095, () => clip(g, 169, () => g.drawImage(texture(k), -170, -170, 340, 340)))
  }
  ring(g, 162, ink, 1.1)
  ring(g, 149, ink, 0.76)
  ring(g, 146, ink, 0.6)
  for (let j = 0; j < 300; j++) {
    if (k !== 1 || j % 5 === 0)
      line(
        g,
        0,
        -161.6,
        0,
        j % 25 === 0 ? -149 : j % 5 === 0 ? -154 : -159.4,
        ink,
        j % 25 === 0 ? 2.1 : j % 5 === 0 ? 0.95 : 0.4,
      )
    if (j % 25 === 0) disk(g, 1.4, p[9], 0, -165)
    g.rotate(TAU / 300)
  }
  for (let i = 0; i < 12; i++) {
    let t = (i * PI) / 6
    g.save()
    g.rotate(t)
    if (k === 1 || dark) {
      g.fillStyle = linear(g, -4, 0, 5, 0, p[1], p[4], p[2], p[0])
      g.fillRect(-3.7, -142, 7.4, i % 3 ? 16 : 25)
      g.fillStyle = ink
      g.fillRect(-1.5, -140, 3, i % 3 ? 13 : 21)
      if (i % 3 === 0 || dark) {
        g.translate(0, -104)
        g.rotate(-t)
        label(g, String(i || 12), 0, 17, 38, ink, sans)
      }
    } else {
      g.translate(0, -125)
      if (k === 4) {
        g.rotate(-t)
        label(g, String(i || 12), 0, 24, 44, ink)
      } else {
        if (i > 3 && i < 9) g.rotate(PI)
        label(g, roman[i], 0, 28, 55, ink)
      }
    }
    g.restore()
  }
  if (k !== 1) {
    ring(g, 96, ink, 0.45)
    ring(g, 93, p[2], 0.6)
    fade(g, 0.12, () => {
      for (let j = 3; j < 90; j += 1.65) ring(g, j, ink, 0.39)
    })
  }
  if (k === 3 || k === 4) {
    g.save()
    g.translate(0, -72)
    motif(g, k === 3 ? 'wing' : 'seal', 12, p[1])
    g.restore()
  }
  label(g, labels.header, -48, 14, 137, ink)
  label(g, labels.subtitle, -31, 7.8, 121, ink, sans)
  label(g, labels.stamp, 51, 11, 118, ink)
  if (labels.stamp) {
    line(g, -19, 64, 19, 64, p[2], 0.9)
    disk(g, 2, p[2], 0, 64)
  }
  disk(g, 171, radial(g, 0, 0, 171, [0, '#00000000'], [0.89, '#00000000'], [0.965, '#1a100b1c'], [1, '#120c0ab0']))
  ring(g, 170, p[0], 1.1)
}
function plate(fn, m, im, scale = 1.5) {
  let s = clamp(scale || 1.5, 1.25, 2.5),
    b = canvas(Math.round(400 * s)),
    g = ctx(b)
  g.scale(s, s)
  g.translate(200, 200)
  b.overflowText = fn(g, m, im)
  return b
}
export function preparePlates(props) {
  const m = story(props)
  const d = props.plateScale || 1.5
  if (props.blank) {
    return { outer: plate(shell, m, null, d), face: plate(dial, m, null, d), k: m.k }
  }
  const { outer, inner: lid, face } = makePlates(m, {}, d)
  return { outer, inner: lid, face, k: m.k, overflowText: lid.overflowText }
}
function makePlates(m, images, scale = 1.5, includeInner = true) {
  return {
    k: m.k,
    d: scale,
    enamel: !!m.artwork,
    outer: plate(shell, m, images.body, scale),
    inner: includeInner ? plate(inner, m, images.emblem, scale) : null,
    face: plate(dial, m, images.face, scale),
    light: includeInner ? canvas(Math.round(400 * scale)) : null,
  }
}
function release(set) {
  if (set) for (let key of ['outer', 'inner', 'face', 'light']) free(set[key])
}
// 只接受本地字符串源或已给出的图像对象，异步解码不阻塞首帧
async function decode(source) {
  try {
    if (!source) return null
    if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) return source.width ? source : null
    let im
    if (typeof source === 'string' && isLocalImageUrl(source)) {
      im = new Image()
      im.src = source
    } else if (source instanceof HTMLImageElement) im = source
    else return null
    if (im.decode) await im.decode()
    else if (!im.complete)
      await new Promise((resolve, reject) => {
        im.addEventListener('load', resolve, { once: true })
        im.addEventListener('error', reject, { once: true })
      })
    return im.naturalWidth ? im : null
  } catch (e) {
    return null
  }
}
/* ═════ 三、Physics Stage：固定铰轴、针轴、透镜与金属边缘 ═════ */
// 局部表盘直径 400，铰轴 x=-200，动态求解透视包围盒，不以开合端点插值
function pose(w, a) {
  const h = Math.round(w * 1.02),
    s = sin(a),
    c = cos(a),
    d = F * c - 200 * s >= 0 ? -6 : 6
  function P(u, v = 0, t = d) {
    const q = F / (F - u * s + t * c)
    return { x: (-200 + u * c + t * s) * q, y: v * q, q }
  }
  const left = min(-215, P(400, 0, 6).x - 14, P(400, 0, -6).x - 14),
    bottom = max(231, 16 + (200 * F) / sqrt((F - 200 * s - 6 * abs(c)) ** 2 - (200 * s) ** 2)),
    z = min((0.96 * w) / (215 - left), (0.94 * h) / (320 + bottom))
  return { w, h, a, s, c, d, P, z, x: w / 2 - ((215 + left) * z) / 2, y: h / 2 + ((320 - bottom) * z) / 2 }
}
// 垂直条带透视，背面反序取样，铭文不镜像
function transfer(g, b, M) {
  const { P, d, z } = M,
    l = P(0).x,
    r = P(400).x,
    n = min(300, max(1, Math.ceil(abs(r - l) * z * 0.86))),
    step = 400 / n,
    px = b.width / 400
  for (let j = 0; j < n; j++) {
    let u = j * step,
      A = P(u),
      B = P(u + step),
      q = P(u + step / 2).q,
      W = abs(B.x - A.x)
    if (W < 0.001) continue
    g.drawImage(
      b,
      (d < 0 ? j : n - 1 - j) * step * px,
      0,
      step * px,
      b.height,
      min(A.x, B.x),
      -200 * q,
      W + min(0.52 / z, W * 0.2),
      400 * q,
    )
  }
}
function step(a, v, to, dt) {
  v += ((to - a) * 178 - 19 * v) * dt
  a = clamp(a + v * dt, 0, PI)
  if (a === 0 || a === PI) v *= -0.24
  return abs(a - to) < 0.001 && abs(v) < 0.018 ? [to, 0] : [a, v]
}
function pull(start, dx, width) {
  return clamp(start - (dx * STOP) / (width * 0.55), 0, PI)
}
function settle(a, speed) {
  return a - speed * 0.24 > 1.32 ? STOP : 0
}
function shadow(g, x, y, w, h, alpha) {
  g.save()
  g.translate(x, y)
  g.scale(w, h)
  disk(g, 1, radial(g, 0, 0, 1, 'rgba(8,5,2,' + alpha + ')', 'rgba(8,5,2,' + alpha * 0.62 + ')', '#07040000'))
  g.restore()
}
function bow(g, p, press, winding) {
  g.save()
  g.translate(0, -266)
  let f = metal(g, p)
  g.scale(1, 0.84)
  ring(g, 43, p[0], 13)
  ring(g, 43, f, 11)
  ring(g, 46, p[4], 0.85)
  ring(g, 40, metal(g, p, 1.7), 1.9)
  g.restore()
  g.save()
  g.translate(0, -222 + press * 6)
  let band = linear(g, -20, 0, 22, 0, p[0], p[2], p[4], p[2], p[1], p[0], p[3])
  g.fillStyle = band
  g.fillRect(-12, -40, 24, 67)
  g.fillRect(-20, 14, 40, 11)
  line(g, -20, 17, 20, 17, p[4], 1.3)
  line(g, -20, 22, 20, 22, p[0], 2)
  g.beginPath()
  g.ellipse(0, -10, 27, 21, 0, 0, TAU)
  g.fillStyle = band
  g.fill()
  g.save()
  g.clip()
  for (let j = -16; j < 17; j++) {
    let a = j * 0.147 + winding * 0.147
    if (a < -PI / 2 || a > PI / 2) continue
    let x = 27 * sin(a)
    g.beginPath()
    g.moveTo(x * 0.55, -31)
    g.quadraticCurveTo(x * 1.42, -10, x * 0.58, 11)
    g.lineWidth = 2.5 * max(0.25, cos(a))
    g.strokeStyle = p[0]
    g.stroke()
    g.translate(-0.81, 0)
    g.lineWidth = 0.89
    g.strokeStyle = p[4]
    g.stroke()
    g.translate(0.81, 0)
  }
  g.restore()
  for (let j of [-31, 8]) {
    g.fillStyle = band
    g.fillRect(-16, j, 32, 4)
    line(g, -16, j, 16, j, p[4], 1)
    line(g, -16, j + 4, 16, j + 4, p[0], 1.2)
  }
  g.restore()
}
function hinge(g, p) {
  g.save()
  g.translate(-199, 0)
  for (let j = -2; j < 3; j++) {
    let y = j * 16
    g.fillStyle = linear(g, -11, 0, 10, 0, p[0], p[2], p[4], p[2], p[1], p[0], p[3])
    g.fillRect(-10, y - 7.85, 20, 15.8)
    line(g, -10, y - 7, 10, y - 7, p[3], 1)
    line(g, -9, y + 7, 10, y + 7, p[0], 1.65)
  }
  g.restore()
}
function hands(g, p, sec) {
  function needle(angle, len, w, secondsHand) {
    g.save()
    g.rotate(angle)
    let blue = p[8],
      c = secondsHand ? p[9] : linear(g, -w, 0, w, 0, '#061229', blue, '#4779aa', blue, '#070f26')
    g.shadowColor = '#150a0580'
    g.shadowBlur = 3
    g.shadowOffsetX = 1.4
    g.shadowOffsetY = 2.6
    if (secondsHand) {
      line(g, 0, 34, 0, -len, c, 1.55)
      ring(g, 5.5, c, 2.6, 0, 39)
      disk(g, 2, c, 0, -len + 6)
    } else {
      poly(
        g,
        [
          [0, -len],
          [w, -len * 0.75],
          [w * 0.4, -len * 0.54],
          [w * 0.46, 14],
          [0, 22],
          [-w * 0.46, 14],
          [-w * 0.4, -len * 0.54],
          [-w, -len * 0.75],
        ],
        c,
      )
      g.shadowColor = 'transparent'
      line(g, -0.4, -len + 6, -0.4, 6, '#bce6ff98', 0.85)
      disk(g, w * 1.23, c, 0, -len * 0.73)
      ring(g, w * 0.75, '#c6dcec', 0.78, 0, -len * 0.73)
      disk(g, w * 0.56, p[5], 0, -len * 0.73)
    }
    g.restore()
  }
  needle((sec * TAU) / 43200, 99, 7.3, false)
  needle((sec * TAU) / 3600, 143, 4.7, false)
  disk(g, 9, metal(g, p))
  needle((sec * TAU) / 60, 158, 1, true)
  disk(g, 6, p[0])
  disk(g, 4.4, metal(g, p))
  disk(g, 2.1, p[8])
  disk(g, 0.8, '#fff', -0.7, -0.7)
}
function glass(g, a) {
  clip(g, 170, () => {
    let x = sin(a) * 83
    g.rotate(-0.34 + a * 0.052)
    g.fillStyle = linear(
      g,
      -225 + x,
      0,
      192 + x,
      0,
      [0, '#cdefff08'],
      [0.16, '#ffffff52'],
      [0.19, '#fffefa0a'],
      [0.32, '#ffffff04'],
      [0.34, '#fffdf433'],
      [0.55, '#fcfcff0a'],
      [0.61, '#fffaff00'],
      [0.89, '#9be2ff1a'],
      [1, '#ffffff4a'],
    )
    g.fillRect(-190, -190, 380, 380)
    g.beginPath()
    g.ellipse(-75 + x, -143, 169, 63, -0.18, 0, TAU)
    g.fillStyle = '#ffffff1c'
    g.fill()
    ring(g, 165, linear(g, -98, -155, 92, 137, '#ffffffc7', '#fbffff00', '#f8ffff59'), 1.9)
    g.beginPath()
    g.arc(0, 0, 161, 3.8, 4.5)
    g.lineWidth = 1
    g.strokeStyle = '#ffffffbb'
    g.stroke()
  })
}
function edge(g, M, p) {
  let { P, a } = M
  let at = (t, b) => {
    let q = P(200 + 200 * cos(t), 200 * sin(t), b)
    return [q.x, q.y]
  }
  for (let i = 0; i < 160; i++) {
    let t = (i * TAU) / 160,
      u = t + TAU / 159
    let c = cos(2 * t + a * 3) + 0.46 * sin(7 * t - a)
    poly(
      g,
      [at(t, -6), at(u, -6), at(u, 6), at(t, 6)],
      c > 1.25 ? p[4] : c > 0.56 ? p[3] : c > 0 ? p[2] : c > -0.65 ? p[1] : p[0],
    )
  }
}
// 色板只由离屏组自身的材质编号决定。预览与自检使用同一个六参数入口。
function paintStage(g, M, plates, sec, winding, press) {
  const p = palettes[plates.k]
  let { w, h, x, y, z, a, P, d, s } = M
  g.clearRect(0, 0, w, h)
  g.save()
  g.translate(x, y)
  g.scale(z, z)
  shadow(g, 2, 16, 216, 216, 0.64)
  if (a > 1.45) {
    let v = P(400)
    shadow(g, (v.x - 200) * 0.5, 14, max(15, abs(v.x + 200) * 0.505), 215, 0.48)
  }
  bow(g, p, press, winding)
  disk(g, 202, p[0], 0, 7)
  disk(g, 201, metal(g, p), 0, 5)
  ring(g, 199, p[0], 1.3, 0, 6)
  disk(g, 200, p[0])
  if (a > 0) {
    g.drawImage(plates.face, -200, -200, 400, 400)
    g.save()
    if (plates.enamel) g.scale(dialScale, dialScale)
    hands(g, p, sec)
    g.restore()
    glass(g, a)
    clip(g, 197, () => {
      let t = P(400).x
      let end = clamp(t + 65, -173, 265)
      g.fillStyle = linear(g, -205, 0, end, 0, '#1b0b02a8', '#11070100')
      g.fillRect(-200, -200, 400, 400)
    })
  }
  if (a === 0) {
    g.drawImage(plates.outer, -200.83, -200.83, 401.66, 401.66)
    hinge(g, p)
    g.restore()
    return
  }
  let b = plates.light
  if (plates.angle !== a) {
    let l = ctx(b),
      sL = b.width / 400
    l.setTransform(sL, 0, 0, sL, b.width / 2, b.height / 2)
    l.clearRect(-200, -200, 400, 400)
    l.drawImage(d < 0 ? plates.outer : plates.inner, -200, -200, 400, 400)
    clip(l, 199.6, () => {
      let z0 = sin(2.26 * a - 0.6) * 188
      l.rotate(-0.52 + a * 0.25)
      l.fillStyle = linear(
        l,
        z0 - 148,
        0,
        z0 + 162,
        0,
        [0, '#ffffff00'],
        [0.28, '#fffde80c'],
        [0.465, '#fffdf63b'],
        [0.49, '#fffff552'],
        [0.52, '#ffeeca27'],
        [0.67, '#fff3e017'],
        [1, '#ffffff00'],
      )
      l.fillRect(-202, -202, 404, 404)
      l.fillStyle = 'rgba(15,8,2,' + 0.34 * s * s + ')'
      l.fillRect(-201, -201, 402, 402)
      ring(l, 195, linear(l, -164, z0, 124, -z0, '#ffffff00', '#fff9cfdc', '#ffffff00'), 1.6)
    })
    plates.angle = a
  }
  edge(g, M, p)
  transfer(g, b, M)
  hinge(g, p)
  g.restore()
}
/* ═════ 四、实例控制器：展示状态与持久状态分离；仅完成动作才发送 ═════ */
const css = `:host{display:block;width:100%;min-width:0;max-width:680px;margin:auto;touch-action:pan-y;font:14px/1.6 system-ui,'PingFang SC',sans-serif;overflow-wrap:anywhere}*{box-sizing:border-box;min-width:0;touch-action:pan-y}article{--fg:#302c24;--muted:#675d4d;--line:#62533838;--accent:#715124;--paper:#e7e0d0;--well:radial-gradient(ellipse at 48% 40%,#f5f1e6 0,#ddd5c3 64%,#ccc0a9);color:var(--fg);background:var(--paper);border-radius:9px;overflow:hidden;isolation:isolate}article.dark{--fg:#f4ebd9;--muted:#c0bba8;--line:#eee6c531;--accent:#e7c585;--paper:#172824;--well:radial-gradient(ellipse at 44% 39%,#39574e 0,#1b342f 58%,#0e201e 100%)}article.quiet{--well:linear-gradient(transparent,transparent);background:transparent;color:#3a3b34;--muted:#656659}article.quiet.dark{background:#1d2423;color:#f3efdc;--muted:#bbbdb7}article.stream{border-radius:3px}.top,.foot{display:flex;align-items:center;gap:8px;padding:13px 5%;flex-wrap:wrap}.top{border-bottom:1px solid var(--line)}h3{font:normal 19px/1.45 ${serif};margin:0;flex:1 1 120px}.read{font-size:11px;letter-spacing:.12em;color:var(--accent)}.area{position:relative;width:100%;background:var(--well);aspect-ratio:1/1.02}.area:before{content:'';position:absolute;inset:0;opacity:.28;pointer-events:none;background:repeating-linear-gradient(32deg,#00000012 0 1px,transparent 1px 3px),repeating-linear-gradient(121deg,#ffffff0a 0 1px,transparent 1px 4px)}.quiet .area:before{display:none}canvas{position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none}.hit{position:absolute;background:transparent;border:0;padding:0;margin:0;touch-action:none;-webkit-tap-highlight-color:transparent;cursor:grab;border-radius:50%}.hit:active{cursor:grabbing}.hit:focus-visible{box-shadow:inset 0 0 0 3px var(--accent)}button{color:inherit;font:inherit;cursor:pointer;background:transparent;border:1px solid var(--line);border-radius:20px;padding:6px 14px}button:hover:not(.hit){border-color:var(--accent)}button:focus-visible,summary:focus-visible,.copy:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.foot{flex-direction:column;gap:10px;border-top:1px solid var(--line)}.tools{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}.tools button{font-size:13px}.tools button:first-child{background:var(--accent);color:var(--paper);border-color:transparent}.hint{color:var(--muted);font-size:12px;text-align:center;margin:0}.tick{color:var(--accent);font:12px/1.6 monospace;font-variant-numeric:tabular-nums}.paper{padding:17px 6%;border-top:1px solid var(--line);user-select:text}.copy{max-height:15em;overflow:auto;overscroll-behavior:contain;white-space:pre-wrap;font:17px/1.95 ${serif};padding:4px 8px}.copy p{margin:.55em 0}.copy .sign{text-align:right;font-size:.91em}.copy time{font:15px monospace}.paper summary{cursor:pointer;color:var(--accent);padding:4px}article.stream .top,article.stream .foot{padding:8px 3%}article.stream h3{font-size:16px}.stream .area{max-width:450px;margin:auto}.quiet .tick{display:none}.small .tools button{padding:6px 10px}.small h3{font-size:16px}[hidden]{display:none!important}`
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  let host = document.createElement('div')
  host.style.cssText = 'width:100%;min-width:0;max-width:680px;margin:auto'
  root.append(host)
  let sh = host.attachShadow({ mode: 'open' }),
    style = document.createElement('style')
  style.textContent = css
  sh.append(style)
  let box = document.createElement('article')
  box.lang = 'zh-CN'
  box.setAttribute('aria-label', '互动机械怀表')
  sh.append(box)
  let p = {},
    m,
    area,
    cv,
    g,
    head,
    title,
    readout,
    status,
    tick,
    capBtn,
    lidBtn,
    mainBtn,
    windBtn,
    detail,
    copy,
    plates,
    images = {},
    live = false,
    dead = false,
    active = false,
    io,
    ro,
    raf = 0,
    last = 0,
    generation = 0,
    anchor = 0,
    base = 0,
    M,
    gesture = null,
    st = {},
    a = 0,
    v = 0,
    target = 0,
    pending = false,
    wind = 0,
    press = 0,
    dirty = true,
    decoded = false,
    small = false,
    reported = '',
    timer = 0
  let media = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null
  const reduce = () => !!p.reducedMotion || !!media?.matches,
    now = () => base + (Date.now() - anchor) / 1000,
    canRun = () => !dead && !p.plain && live && !document.hidden
  function el(parent, tag, cls = '', text = '') {
    let n = document.createElement(tag)
    n.className = cls
    n.textContent = text
    parent.append(n)
    return n
  }
  function button(parent, cls, text, aria) {
    let b = el(parent, 'button', cls, text)
    b.type = 'button'
    if (aria) b.setAttribute('aria-label', aria)
    return b
  }
  function tell() {
    if (!dead && typeof p.onStateChange === 'function') p.onStateChange({ ...st })
  }
  function content() {
    copy.replaceChildren()
    if (p.plain) {
      let t = el(copy, 'time', '', stamp(base))
      t.dateTime = stamp(base)
    }
    if (m.note) el(copy, 'p', '', m.note)
    if (m.sign) el(copy, 'p', 'sign', m.sign)
  }
  function build() {
    box.replaceChildren()
    head = el(box, 'div', 'top')
    title = el(head, 'h3')
    readout = el(head, 'span', 'read')
    area = null
    cv = g = null
    detail = null
    capBtn = lidBtn = mainBtn = windBtn = null
    if (p.plain) {
      copy = el(el(box, 'div', 'paper'), 'div', 'copy')
      copy.tabIndex = 0
      content()
      return
    }
    area = el(box, 'div', 'area')
    area.setAttribute('role', 'group')
    area.setAttribute('aria-label', '怀表。按表冠解锁，向左拖表盖。方向键左右开合，上下上弦，Escape 复原。')
    lidBtn = button(area, 'hit lid', '', '表盖')
    capBtn = button(area, 'hit crown', '', '按表冠解锁，横拖上弦')
    for (let b of [lidBtn, capBtn]) {
      b.addEventListener('pointerdown', down)
      b.addEventListener('pointermove', move)
      b.addEventListener('pointerup', up)
      b.addEventListener('pointercancel', cancel)
      b.addEventListener('lostpointercapture', cancel)
      b.addEventListener('click', (e) => {
        if (e.detail === 0 && !gesture) (b === capBtn ? crown : toggle)()
      })
    }
    let foot = el(box, 'div', 'foot')
    status = el(foot, 'p', 'hint')
    status.setAttribute('role', 'status')
    let tools = el(foot, 'div', 'tools')
    mainBtn = button(tools, '', '按表冠')
    windBtn = button(tools, '', '上弦')
    tick = el(tools, 'span', 'tick')
    tick.style.alignSelf = 'center'
    mainBtn.onclick = toggle
    windBtn.onclick = () => windBy(1)
    detail = el(box, 'details', 'paper')
    el(detail, 'summary', '', '展开铭文')
    copy = el(detail, 'div', 'copy')
    copy.tabIndex = 0
    content()
    detail.hidden = true
  }
  function sync() {
    if (dead) return
    box.className =
      (p.dark ? 'dark ' : '') + (['quiet', 'stream'].includes(p.mode) ? p.mode : 'book') + (small ? ' small' : '')
    title.textContent = m.name
    title.hidden = !m.name
    head.hidden = !m.name && !st.read && !p.plain
    readout.textContent = st.read ? '已读' : p.plain ? '怀表' : '未读'
    box.dataset.phase = p.plain
      ? 'plain'
      : gesture || pending
        ? 'operating'
        : st.open
          ? 'open'
          : st.unlatched
            ? 'released'
            : st.read
              ? 'reclosed'
              : 'closed'
    if (p.plain) return
    let action = target === STOP ? '合上表盖' : target === POP ? '掀开表盖' : '按下表冠'
    mainBtn.textContent = action
    lidBtn.setAttribute('aria-label', action)
    lidBtn.setAttribute('aria-expanded', String(!!st.open))
    capBtn.setAttribute('aria-label', target === 0 ? '按下表冠解锁，横向拖动上弦' : '表冠，点击或横向拖动上弦')
    let hint =
      target === STOP
        ? '向右推回表盖 · 已读会保留'
        : target === POP
          ? '锁扣已弹开 · 点表盖或向左掀开'
          : '按下顶部表冠解锁 · 横拖表冠上弦'
    if (status.textContent !== hint) status.textContent = hint
    tick.textContent = '✦ ' + String(wind).padStart(2, '0')
    tick.setAttribute('aria-label', '累计上弦 ' + wind + ' 格')
    detail.hidden = !(st.open && (m.note || m.sign))
    if (detail.hidden) detail.open = false
    detail.firstElementChild.textContent = plates?.inner?.overflowText ? '铭文较长 · 展开全文' : '展开铭文与落款'
  }
  function placeHit(b, x, y, w, h) {
    b.style.left = x - w / 2 + 'px'
    b.style.top = y - h / 2 + 'px'
    b.style.width = w + 'px'
    b.style.height = h + 'px'
  }
  function hits() {
    let { x, y, z, P } = M
    let r = max(32, min(58, z * 65))
    placeHit(capBtn, x, y - 234 * z, r + 6, r)
    let L = P(0),
      R = P(400),
      width = max(30, abs(R.x - L.x) * z)
    placeHit(lidBtn, x + ((R.x + L.x) * z) / 2, y, width, min(400 * z * P(200).q, M.h * 0.83))
  }
  function stop() {
    if (raf) frames.cancelAnimationFrame(raf)
    if (timer) clearTimeout(timer)
    timer = raf = last = 0
  }
  function clearPlates() {
    release(plates)
    plates = null
    dirty = true
    reported = ''
  }
  function releaseAll() {
    generation++
    clearPlates()
    images = {}
    decoded = false
    if (cv) {
      free(cv)
      cv.remove()
    }
    cv = g = null
    if (active) {
      active = false
      leave()
    }
  }
  function loadSlots() {
    if (decoded) return
    decoded = true
    let epoch = ++generation,
      src = p.textures || {}
    for (let key of slots)
      if (src[key])
        decode(src[key]).then((im) => {
          if (dead || epoch !== generation || !im) return
          images[key] = im
          dirty = true
          wake()
        })
  }
  function ensure() {
    if (!active) {
      clients++
      active = true
    }
    if (!cv) {
      cv = canvas(1)
      cv.setAttribute('role', 'img')
      area.prepend(cv)
      g = ctx(cv)
    }
    loadSlots()
    if (dirty || !plates) {
      clearPlates()
      if (p.prepared) {
        const d = p.plateScale || 1.5
        plates = { k: m.k, d, outer: p.prepared.outer, face: p.prepared.face, inner: p.prepared.inner || null, light: p.prepared.inner ? canvas(Math.round(400 * d)) : null }
        if (plates.inner && p.prepared.overflowText) plates.inner.overflowText = p.prepared.overflowText
        p.prepared = null
      } else plates = makePlates(m, images, p.plateScale || 1.5, a > 0 || st.open)
      dirty = false
      sync()
    }
    cv.setAttribute(
      'aria-label',
      (m.name || '怀表') +
        '，' +
        names[m.k] +
        '，' +
        (st.open ? '已开盖，起始时间 ' + stamp(base) : st.unlatched ? '已解锁' : '闭合'),
    )
  }
  function finish() {
    pending = false
    let open = target === STOP
    st = { ...st, open, unlatched: target === POP, read: st.read || open, winding: wind }
    sync()
    tell()
  }
  function draw() {
    if (!canRun() || !area) return false
    let w = area.getBoundingClientRect().width
    if (!(w > 0)) return false
    ensure()
    if (a > 0 && plates && (!plates.inner || !plates.light)) {
      const d = plates.d || p.plateScale || 1.5
      if (!plates.inner) plates.inner = plate(inner, m, images.emblem, d)
      if (!plates.light) plates.light = canvas(Math.round(400 * d))
    }
    let ratio = clamp(window.devicePixelRatio || 1, 1.5, 2.5)
    M = pose(w, a)
    let W = Math.round(w * ratio),
      H = Math.round(M.h * ratio)
    if (cv.width !== W || cv.height !== H) {
      cv.width = W
      cv.height = H
    }
    g.setTransform(W / w, 0, 0, H / M.h, 0, 0)
    let key = [w, a, wind, press > 0, st.open].join('/')
    if (key !== reported) {
      hits()
      reported = key
    }
    paintStage(g, M, plates, reduce() ? floor(now()) : now(), (wind * 0.37 + press * 0.34) % 1, press)
    return true
  }
  function fault(e) {
    stop()
    console.error(e)
    releaseAll()
    p = { ...p, plain: true }
    build()
    sync()
    el(box, 'div', 'paper', '画布不可用，已显示文字：' + e.message)
  }
  function frame(ts) {
    raf = 0
    if (!canRun()) return
    let dt = last ? clamp((ts - last) / 1000, 0, 0.06) : 1 / 60
    last = ts
    if (!gesture) {
      if (reduce()) {
        a = target
        v = press = 0
      } else {
        press = max(0, press - dt * 4.3)
        for (let n = max(1, Math.ceil(dt * 120)), i = 0; i < n; i++) [a, v] = step(a, v, target, dt / n)
      }
      if (pending && a === target && !v) finish()
    }
    if (!canRun()) return
    try {
      if (!draw()) return
    } catch (e) {
      fault(e)
      return
    }
    if (raf || timer) return
    if (!gesture && (a !== target || v || press || pending || (a > 0 && !reduce())))
      raf = frames.requestAnimationFrame(frame)
    else {
      last = 0
      if (!gesture && a > 0 && reduce()) timer = setTimeout(wake, 1000)
    }
  }
  function wake() {
    if (!canRun()) return
    stop()
    frame(performance.now())
  }
  function aim(t) {
    if (!canRun() || gesture) return
    if (t === target && !pending && a === t) return
    target = t
    pending = true
    sync()
    wake()
  }
  function crown() {
    if (target === 0) {
      press = 1
      aim(POP)
    } else windBy(1)
  }
  function toggle() {
    if (gesture) return
    if (target === 0) crown()
    else aim(target === POP ? STOP : 0)
  }
  function windBy(n) {
    if (!canRun() || gesture) return
    let next = clamp(wind + n, 0, 9999)
    if (next === wind) return
    wind = next
    press = 0.65
    st = { ...st, winding: wind }
    sync()
    wake()
    tell()
  }
  function down(e) {
    if (!canRun() || gesture || e.button !== 0 || e.isPrimary === false || !M) return
    let b = e.currentTarget
    gesture = {
      b,
      id: e.pointerId,
      x: e.clientX,
      t: e.timeStamp,
      lastX: e.clientX,
      speed: 0,
      start: a,
      origin: target,
      wind,
      drag: false,
      cap: b === capBtn,
      width: M.w,
    }
    e.preventDefault()
    try {
      b.setPointerCapture(e.pointerId)
    } catch (_) {}
    stop()
    v = 0
    if (gesture.cap) press = 1
    sync()
    wake()
  }
  function move(e) {
    let d = gesture
    if (!d || e.pointerId !== d.id) return
    e.preventDefault()
    let dx = e.clientX - d.x
    if (!d.drag && abs(dx) < 5) return
    d.drag = true
    let dt = max(9, e.timeStamp - d.t)
    d.speed = clamp(((e.clientX - d.lastX) * 1000) / (dt * d.width), -2, 2)
    d.t = e.timeStamp
    d.lastX = e.clientX
    if (reduce()) return
    if (d.cap) {
      let tooth = Math.trunc(dx / max(7, d.width * 0.021))
      wind = clamp(d.wind + abs(tooth), 0, 9999)
      press = 0.23 + 0.68 * abs(sin((dx / max(7, d.width * 0.021)) * PI))
      tick.textContent = '✦ ' + String(wind).padStart(2, '0')
    } else if (d.origin !== 0) a = pull(d.start, dx, d.width)
    wake()
  }
  function drop() {
    let d = gesture
    gesture = null
    if (d) {
      try {
        if (d.b.hasPointerCapture(d.id)) d.b.releasePointerCapture(d.id)
      } catch (_) {}
    }
    return d
  }
  function up(e) {
    if (!gesture || gesture.id !== e.pointerId) return
    e.preventDefault()
    let d = drop()
    if (!d.drag) {
      if (d.cap) crown()
      else toggle()
      return
    }
    if (d.cap) {
      if (reduce()) wind = clamp(d.wind + max(1, floor(abs(e.clientX - d.x) / 10)), 0, 9999)
      press = 0.5
      st = { ...st, winding: wind }
      sync()
      wake()
      if (wind !== d.wind) tell()
    } else if (d.origin === 0) crown()
    else {
      if (reduce()) a = pull(d.start, e.clientX - d.x, d.width)
      let t = settle(a, e.timeStamp - d.t > 120 ? 0 : d.speed)
      v = reduce() ? 0 : -d.speed * 2
      target = t
      pending = t !== d.origin || pending
      sync()
      wake()
    }
  }
  function cancel(e) {
    if (!gesture || (e && gesture.id !== e.pointerId)) return
    let d = drop()
    wind = d.wind
    target = d.origin
    press = 0
    sync()
    wake()
  }
  function keys(e) {
    if (p.plain || e.altKey || e.metaKey || e.ctrlKey || !canRun()) return
    if (e.key === 'Escape') {
      cancel()
      detail.open = false
      aim(0)
      return
    }
    if (e.target.closest('.copy,summary')) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      if (!e.repeat) {
        cancel()
        if (e.key === 'ArrowRight') aim(0)
        else if (target === 0) crown()
        else aim(STOP)
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      windBy(e.key === 'ArrowUp' ? 1 : -1)
    }
  }
  function visible(vv) {
    live = vv
    if (canRun()) wake()
    else {
      stop()
      cancel()
    }
  }
  function checkView() {
    let q = host.getBoundingClientRect()
    visible(q.width > 0 && q.bottom > 0 && q.right > 0 && q.top < innerHeight && q.left < innerWidth)
  }
  function resize() {
    let narrow = host.clientWidth < 400
    if (small !== narrow) {
      small = narrow
      sync()
    }
    if (!io) checkView()
    else wake()
  }
  function docChange() {
    if (document.hidden) {
      stop()
      cancel()
    } else checkView()
  }
  function update(next = {}) {
    if (dead) return
    let prev = p,
      old = m
    p = { ...p, ...next }
    m = story(p)
    let fieldsChanged = !old || ['name', 'time', 'note', 'sign'].some((k) => old[k] !== m[k])
    let rebuild = !old || !!p.plain !== !!prev.plain
    let newState = !old || fieldsChanged || Object.prototype.hasOwnProperty.call(next, 'state')
    if (newState || rebuild) {
      stop()
      drop()
      let state = newState ? next.state || {} : st
      st = {
        ...state,
        read: !!(state.read || state.open),
        open: !!state.open,
        unlatched: !!state.unlatched && !state.open,
        winding: clamp(floor(+state.winding || 0), 0, 9999),
      }
      wind = st.winding
      target = a = st.open ? STOP : st.unlatched ? POP : 0
      v = press = 0
      pending = false
    }
    if (fieldsChanged || (next.state && Object.keys(next.state).length === 0)) {
      anchor = Date.now()
      base = seconds(m.time) ?? local()
    }
    if (rebuild) {
      releaseAll()
      build()
    } else if (fieldsChanged) content()
    if (!old || fieldsChanged || 'skin' in next) dirty = true
    if ('textures' in next) {
      images = {}
      decoded = false
      dirty = true
      generation++
    }
    sync()
    if (p.plain) {
      stop()
      return
    }
    checkView()
  }
  function dispose() {
    if (dead) return
    dead = true
    stop()
    drop()
    ro?.disconnect()
    io?.disconnect()
    window.removeEventListener('resize', resize)
    window.removeEventListener('scroll', checkView, true)
    document.removeEventListener('visibilitychange', docChange)
    box.removeEventListener('keydown', keys)
    media?.removeEventListener?.('change', wake)
    releaseAll()
    box.replaceChildren()
    host.remove()
    p = {}
    m = null
    area =
      cv =
      g =
      head =
      title =
      readout =
      status =
      tick =
      capBtn =
      lidBtn =
      mainBtn =
      windBtn =
      detail =
      copy =
        null
  }
  box.addEventListener('keydown', keys)
  document.addEventListener('visibilitychange', docChange)
  media?.addEventListener?.('change', wake)
  window.addEventListener('resize', resize)
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((entries) => {
      let e = entries[entries.length - 1]
      visible(e.isIntersecting && e.intersectionRatio > 0)
    })
    io.observe(host)
  } else window.addEventListener('scroll', checkView, true)
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(resize)
    ro.observe(host)
  }
  small = host.clientWidth < 400
  update(initialProps)
  return { update, dispose }
}
