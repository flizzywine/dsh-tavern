// universal-thermal-receipt-fixed.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

const { PI, min, max, sin, cos, abs, exp, floor, ceil, round: iround } = Math,
  T = PI * 2,
  clamp = (x, l, h) => min(h, max(l, x)),
  unit = (x) => clamp(x, 0, 1),
  mix = (a, b, t) => a + (b - a) * t,
  E = (t) => t * t * (3 - 2 * t)
const names = ['雾瓷白', '曜石黑', '拉丝银', '冰川薄荷', '深海蓝'],
  stocks = ['温白热敏', '再生砂纸', '冷白微格', '薄荷水纹', '粉杏纤维'],
  badges = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none'],
  slots = ['body', 'paper', 'emblem'],
  keys = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副题: 'subtitle' },
  notice = '演示 · 非真实支付凭证'
function split(line) {
  let s = String(line),
    m = /【\s*小票\s*[｜|]/.exec(s)
  if (!m) return null
  let list = [],
    part = '',
    depth = 0,
    i = m.index + m[0].length
  for (; i < s.length; i++) {
    let c = s[i]
    if (c === '\\' && /[|｜【】\\]/.test(s[i + 1] || '')) {
      part += c + s[++i]
      continue
    }
    if (c === '【') depth++
    if (c === '】') {
      if (!depth) return { before: s.slice(0, m.index + m[0].length), list: [...list, part], after: s.slice(i) }
      depth--
    }
    if (!depth && (c === '|' || c === '｜')) {
      list.push(part)
      part = ''
    } else part += c
  }
  return null
}
const option = (t) => t.trim().match(/^(风格|抬头|印章|封条|副题|徽章|外壳|纸张)\s*[=＝]([\s\S]*)$/)
function parse(line) {
  let z = split(line)
  if (!z) return null
  let fields = [],
    skin = { labels: {} }
  for (let raw of z.list) {
    let s = raw.replace(/\\([|｜【】\\])/g, '$1'),
      m = option(s)
    if (!m) {
      fields.push(s)
      continue
    }
    let k = m[1],
      v = m[2].trim()
    if (keys[k]) skin.labels[keys[k]] = v
    else skin[{ 风格: 'preset', 徽章: 'emblem', 外壳: 'body', 纸张: 'paper' }[k]] = v
  }
  if (fields.length > 4) fields = [fields[0], fields[1], fields.slice(2, -1).join('\n'), fields.at(-1)]
  while (fields.length < 4) fields.push('')
  return { fields, skin }
}
function revise(line, patch) {
  let z = split(line)
  if (!z) return line
  let a = z.list.filter((t) => {
    let m = option(t)
    return !m || !(m[1] in patch)
  })
  for (let k of Object.keys(patch)) if (patch[k]) a.push(k + '=' + patch[k])
  return z.before + a.join('｜') + z.after
}
function resolve(s, arr = names, def = 0) {
  let i = arr.indexOf(s)
  if (i >= 0) return i
  let b = String(s ?? '')
      .trim()
      .toLowerCase(),
    a =
      arr === stocks
        ? ['warm', 'kraft', 'grid', 'water', 'peach']
        : ['porcelain', 'graphite', 'silver', 'mint', 'navy']
  i = a.indexOf(b)
  return i < 0 ? def : i
}
function story(p) {
  let s = p.skin || {},
    k = resolve(s.preset),
    f = Array.from({ length: 4 }, (_, i) => String(p.fields?.[i] ?? '')),
    labels = { header: 'P A P E R', stamp: 'DEMO', seal: 'THERMAL', subtitle: 'DIRECT THERMAL', ...s.labels }
  for (let key of Object.keys(labels)) labels[key] = String(labels[key] ?? '')
  return {
    f,
    k: resolve(s.body, names, k),
    j: resolve(s.paper, stocks, k),
    badge: badges.includes(s.emblem) ? s.emblem : 'compass',
    labels,
  }
}
/* ═════ 二、SurfaceSkin：离屏表面图板；不读取舞台坐标 ═════ */
const sans = 'system-ui,"PingFang SC","Microsoft YaHei",sans-serif',
  mono = 'ui-monospace,"SFMono-Regular",Consolas,"Liberation Mono","PingFang SC",monospace'
const cases = [
  ['#fffef6', '#e7e5dc', '#bbbcb4', '#858881', '#4c504d', '#424743', '#ff8860', '#cc3d19', '#fff9ee'],
  ['#646b70', '#34393f', '#24272b', '#13171a', '#08090b', '#e4e2d9', '#e4ef8d', '#97ac45', '#263422'],
  ['#f8fbfd', '#c3ccd2', '#8b969e', '#626e74', '#343e45', '#283944', '#353d48', '#121921', '#f3fcff'],
  ['#d8fff0', '#8fd8c5', '#54a996', '#297160', '#164539', '#103f39', '#fffcda', '#d6c499', '#426255'],
  ['#526e9a', '#253c61', '#162b46', '#101b31', '#080f1c', '#e8edf3', '#ffc680', '#e17739', '#402712'],
]
const papers = [
  ['#fffef6', '#eee8d8', '#282a2b', '#a4432b'],
  ['#f6e6c8', '#d6bc94', '#382e25', '#99502b'],
  ['#fcfeff', '#e1ebf3', '#1e2e42', '#26629b'],
  ['#effff3', '#cfe7d7', '#153a32', '#237461'],
  ['#fff3ed', '#edcec6', '#462e33', '#9e3e50'],
]
function canvas(w, h = w) {
  let b = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  b.width = w
  b.height = h
  return b
}
function ctx(b, read = false) {
  let g = b.getContext('2d', read ? { willReadFrequently: true } : undefined)
  if (!g) throw Error('Canvas 2D 不可用')
  return g
}
function free(b) {
  if (b?.close) return b.close()
  if (b) b.width = b.height = 0
}
function grad(h, s) {
  if (s.length < 2) throw Error('渐变缺色')
  s.forEach((c, i) => h.addColorStop(i / (s.length - 1), c))
  return h
}
const lin = (g, x, y, X, Y, ...s) => grad(g.createLinearGradient(x, y, X, Y), s),
  rad = (g, x, y, r, ...s) => grad(g.createRadialGradient(x, y, 0, x, y, r), s)
function round(g, x, y, w, h, r) {
  r = min(r, w / 2, h / 2)
  g.beginPath()
  g.moveTo(x + r, y)
  g.lineTo(x + w - r, y)
  g.quadraticCurveTo(x + w, y, x + w, y + r)
  g.lineTo(x + w, y + h - r)
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  g.lineTo(x + r, y + h)
  g.quadraticCurveTo(x, y + h, x, y + h - r)
  g.lineTo(x, y + r)
  g.quadraticCurveTo(x, y, x + r, y)
  g.closePath()
}
function fill(g, c) {
  g.fillStyle = c
  g.fill()
}
function stroke(g, c, w = 1) {
  g.lineWidth = w
  g.strokeStyle = c
  g.stroke()
}
function box(g, x, y, w, h, c, r = 0) {
  if (r) {
    round(g, x, y, w, h, r)
    fill(g, c)
  } else {
    g.fillStyle = c
    g.fillRect(x, y, w, h)
  }
}
function line(g, x, y, X, Y, c, w = 1) {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(X, Y)
  stroke(g, c, w)
}
function oval(g, x, y, w, h, c) {
  g.beginPath()
  g.ellipse(x, y, w, h, 0, 0, T)
  fill(g, c)
}
function circle(g, x, y, r, c) {
  g.beginPath()
  g.arc(x, y, r, 0, T)
  fill(g, c)
}
function ring(g, x, y, r, c, w = 1) {
  g.beginPath()
  g.arc(x, y, r, 0, T)
  stroke(g, c, w)
}
function clip(g, fn) {
  g.save()
  g.clip()
  fn()
  g.restore()
}
function fade(g, n, fn) {
  g.save()
  g.globalAlpha *= n
  fn()
  g.restore()
}
function at(g, x, y, a, fn) {
  g.save()
  g.translate(x, y)
  g.rotate(a)
  fn()
  g.restore()
}
function type(g, n, weight = 500, f = mono) {
  g.font = weight + ' ' + n + 'px ' + f
  g.textBaseline = 'middle'
}
function label(g, s, x, y, n, w, c, weight = 500, align = 'center', f = mono) {
  if (!s) return
  type(g, n, weight, f)
  g.textAlign = align
  g.fillStyle = c
  g.fillText(s, x, y, w)
}
function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
// 共用微纹和本地图像解码；宿主提供的位图不转移所有权。
const tiles = new Map(),
  photos = new Map()
let clients = 0
function leave() {
  if (--clients === 0) {
    tiles.forEach(free)
    tiles.clear()
  }
}
function tile(id) {
  if (tiles.has(id)) return tiles.get(id)
  let r = rng(194 + id),
    b = canvas(256),
    g = ctx(b),
    im = g.createImageData(256, 256),
    d = im.data
  for (let y = 0, i = 0; y < 256; y++)
    for (let x = 0; x < 256; x++, i += 4) {
      let n = (r() - 0.5) * [31, 53, 26, 14, 31, 19, 42, 17, 16, 26][id]
      if (id === 1) n += 12 * sin(x * 1.57) * cos(y * 1.57)
      if (id === 2) n += 12 * sin(y * 2.65)
      if (id === 4) n += 12 * cos((x * PI) / 4)
      if (id === 5) n += 5 * sin((PI * y) / 2)
      if (id === 8) n += 6 * sin(((x + 6 * cos((y * T) / 64)) * T) / 16)
      d[i] = d[i + 1] = d[i + 2] = n > 0 ? 255 : 0
      d[i + 3] = abs(n)
    }
  g.putImageData(im, 0, 0)
  if (id === 2)
    for (let i = 0; i < 1300; i++) {
      let x = r() * 300 - 50,
        y = r() * 256
      line(g, x, y, x + r() * 112, y, r() > 0.5 ? '#ffffff23' : '#1c39471c', 0.25 + r() * 0.62)
    }
  if (id === 3)
    for (let i = 0; i < 170; i++)
      circle(g, r() * 256, r() * 256, 0.4 + r() * 1.4, i % 2 ? '#f4fff059' : '#17655c3c')
  if (id === 7)
    for (let x = 0; x < 256; x += 16) {
      line(g, x, 0, x, 256, '#39729a20', 0.7)
      line(g, 0, x, 256, x, '#39729a20', 0.7)
    }
  if (id === 6 || id === 9)
    for (let i = 0; i < 760; i++) {
      let x = r() * 256,
        y = r() * 256,
        t = r() * PI,
        l = r() * 7 + 1
      line(g, x, y, x + l * cos(t), y + l * sin(t) * 0.65, i % 3 ? '#62413022' : '#ffffff80', 0.4 + r() * 0.85)
    }
  tiles.set(id, b)
  return b
}
function grain(g, id, x, y, w, h, a = 1) {
  let p = g.createPattern(tile(id), 'repeat')
  if (p) fade(g, a, () => box(g, x, y, w, h, p))
}
async function decode(v) {
  try {
    if (typeof v === 'string') {
      if (!isLocalImageUrl(v)) return null
      let im = new Image()
      im.src = v
      v = im
    }
    if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) return v.width && v.height ? v : null
    if (v instanceof HTMLImageElement) {
      if (v.decode) await v.decode()
      return v.naturalWidth && v.naturalHeight ? v : null
    }
  } catch {}
  return null
}
function acquire(src) {
  let o = photos.get(src)
  if (!o) {
    o = { n: 0, p: decode(src) }
    photos.set(src, o)
  }
  o.n++
  return {
    p: o.p,
    release() {
      if (!--o.n) photos.delete(src)
    },
  }
}
function photo(g, im, x, y, w, h, a = 1, fit = false) {
  if (!im) return false
  g.save()
  try {
    let W = im.naturalWidth || im.width,
      H = im.naturalHeight || im.height
    if (!(W > 0 && H > 0)) return false
    let k = (fit ? min : max)(w / W, h / H)
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    g.globalAlpha *= a
    g.drawImage(im, x + (w - W * k) / 2, y + (h - H * k) / 2, W * k, H * k)
    return true
  } catch {
    return false
  } finally {
    g.restore()
  }
}
function emblem(g, m, im, x, y, r, c) {
  if (photo(g, im, x - r, y - r, r * 2, r * 2, 1, true) || m.badge === 'none') return
  let id = m.badge
  g.save()
  g.translate(x, y)
  g.scale(r / 50, r / 50)
  g.strokeStyle = g.fillStyle = c
  g.lineWidth = 4
  g.lineJoin = 'round'
  g.lineCap = 'round'
  const path = (s) => g.stroke(new Path2D(s))
  if (id === 'compass' || id === 'star') {
    let n = id === 'star' ? 5 : 8
    if (n === 8) ring(g, 0, 0, 32, c, 2.7)
    for (let i = 0; i < n; i++) {
      let h = n === 8 && i % 2 ? 27 : 49,
        b = n === 8 ? 8 : 14
      g.beginPath()
      g.moveTo(0, -h)
      g.lineTo(-b, -6)
      g.lineTo(0, 4)
      g.closePath()
      fill(g, c)
      path('M0 2L' + b + ' -6L0 -' + h)
      g.rotate(T / n)
    }
  } else if (id === 'anchor') {
    ring(g, 0, -35, 8, c, 5)
    path('M0 -26V41 M-20 -16H20 M-40 4Q-31 36 0 41Q31 36 40 4 M-46 21L-40 4L-25 13 M46 21L40 4L25 13')
  } else if (id === 'wing') {
    for (let i = 0; i < 2; i++) {
      path('M-2 27Q-37 20 -48 -30L-14 -18Q-2 -12 -2 2Z M-7 13L-32 -2 M-6 3L-37 -15')
      g.scale(-1, 1)
    }
  } else if (id === 'crown') {
    path('M-34 18L-43 -24L-18 -4L0 -35L18 -4L43 -24L34 18Z M-32 29H32 M-15 6H15')
    for (let x of [-43, 0, 43]) circle(g, x, x ? -26 : -38, 5, c)
  } else if (id === 'seal') {
    ring(g, 0, 0, 42, c, 3)
    for (let i = 0; i < 6; i++) {
      g.beginPath()
      g.ellipse(0, -15, 8, 19, 0, 0, T)
      stroke(g, c, 3)
      g.rotate(PI / 3)
    }
  } else if (id === 'gear') {
    ring(g, 0, 0, 30, c, 10)
    ring(g, 0, 0, 10, c, 6)
    for (let i = 0; i < 12; i++) {
      box(g, -5, -44, 10, 13, c)
      if (i % 2 === 0) box(g, -3, -31, 6, 21, c)
      g.rotate(PI / 6)
    }
  } else
    path(
      'M0 -43Q14 -32 36 -32L33 3Q30 29 0 45Q-30 29 -33 3L-36 -32Q-14 -32 0 -43Z M0 -35V36 M-29 -9H29 M-23 -22L-11 -14 M23 -22L11 -14 M-21 2L-8 17 M21 2L8 17',
    )
  g.restore()
}
// 与初版相同的外壳图板，局部零点就是胶辊切线。
const metal = (g, y, h) => lin(g, 0, y, 0, y + h, '#242a2c', '#fff', '#a1a9ac', '#50595d', '#dce0dd', '#323b40')
function paintBodyHeader(g, m, images) {
  let p = cases[m.k],
    L = m.labels
  fade(g, 0.82, () => {
    emblem(g, m, images.emblem, 320, -90, 21, p[5])
    label(g, L.header, 320, -52, 15, 217, p[5], 700)
    for (let x of [166, 446]) {
      line(g, x, -87, x + 28, -87, p[5], 1)
      for (let j = 0; j < 3; j++) line(g, x + j * 14, -90, x + j * 14, -84, p[5], 1)
    }
  })
}
function shell(m, images, scale = 1.25, blank = false) {
  let s = clamp(scale || 1.25, 1, 2),
    b = canvas(iround(640 * s), iround(400 * s)),
    g = ctx(b),
    k = m.k,
    p = cases[k],
    L = m.labels
  g.setTransform(s, 0, 0, s, 0, 180 * s)
  let side = lin(g, 60, 0, 580, 0, p[4], p[2], p[1], p[2], p[2], p[3], p[4])
  for (let x of [112, 446]) {
    box(g, x, 175, 82, 32, '#161c1c', 12)
    box(g, x + 5, 199, 72, 3, '#363a3b', 1.5)
  }
  box(g, 67, -88, 506, 286, lin(g, 67, 0, 573, 0, p[4], p[3], p[2], p[2], p[3], p[4]), 53)
  box(g, 63, -108, 514, 293, '#161b1c', 57)
  box(g, 61, -119, 518, 300, side, 58)
  round(g, 61, -119, 518, 300, 58)
  clip(g, () => {
    grain(g, k, 60, -120, 520, 305, 0.7)
    box(
      g,
      60,
      13,
      520,
      170,
      lin(g, 0, 10, 0, 184, '#10131153', '#ffffff03', '#fffefa26', '#1115160c', '#0a121445'),
    )
    box(g, 60, 144, 520, 43, lin(g, 0, 144, 0, 187, '#1c272800', '#0b0f1141'))
  })
  function hood(d) {
    g.beginPath()
    g.moveTo(157, -168 + d)
    g.lineTo(483, -168 + d)
    g.bezierCurveTo(533, -168 + d, 544, -143 + d, 554, -103 + d)
    g.lineTo(577, -7 + d)
    g.bezierCurveTo(591, 54 + d, 558, 79 + d, 509, 81 + d)
    g.lineTo(131, 81 + d)
    g.bezierCurveTo(82, 79 + d, 49, 54 + d, 63, -7 + d)
    g.lineTo(86, -103 + d)
    g.bezierCurveTo(96, -143 + d, 107, -168 + d, 157, -168 + d)
    g.closePath()
  }
  hood(9)
  fill(g, p[4])
  hood(6)
  fill(g, side)
  hood(3)
  fill(g, '#151b1d')
  hood(0)
  fill(g, lin(g, 0, -168, 0, 81, p[0], p[1], p[1], p[1], p[2]))
  clip(g, () => {
    box(
      g,
      55,
      -170,
      530,
      265,
      lin(
        g,
        59,
        0,
        581,
        0,
        '#0813114c',
        '#ffffff1d',
        '#ffffff09',
        '#ffffff00',
        '#ffffff00',
        '#111b2214',
        '#07141652',
      ),
    )
    photo(g, images.body, 55, -170, 530, 265, 0.57)
    grain(g, k, 55, -170, 530, 265, 0.94)
    if (k === 3) {
      for (let i = 0; i < 8; i++) box(g, 100 + i * 60, -122, 20, 174, '#f0fff519', 9)
      box(g, 79, -119, 482, 177, lin(g, 79, 0, 561, 0, '#55ffc931', '#00673e10', '#fff8cc30'), 56)
    }
    if (k === 4)
      for (let x of [105, 535])
        for (let j = -3; j <= 3; j++) {
          line(g, x + j * 5, -75, x + j * 6, -28, '#02163480', 2)
          line(g, x + 2 + j * 5, -75, x + 2 + j * 6, -28, '#b6cff638', 1)
        }
    box(g, 54, -169, 534, 19, lin(g, 0, -169, 0, -150, '#ffffff8a', '#ffffff00'))
    box(g, 54, 46, 534, 36, lin(g, 0, 46, 0, 82, '#ffffff00', '#ffffff14', '#ffffff4d', '#0a141338', '#09101170'))
    hood(0)
    stroke(g, lin(g, 0, -169, 0, 82, '#ffffffd9', '#ffffff50', '#0b141e65'), 5)
    hood(0)
    stroke(g, '#ffffff60', 1.5)
  })
  box(g, 129, -148, 382, 28, '#ffffff65', 14)
  box(g, 129, -149, 382, 27, p[3], 14)
  box(g, 133, -147, 374, 22, lin(g, 0, -147, 0, -125, '#030608', '#10191c', '#434b4c'), 11)
  box(g, 153, -142, 334, 12, lin(g, 0, -142, 0, -130, '#4c5655', '#858f8c', '#343c3f', '#14191b'), 6)
  for (let i = 0; i < 83; i++) line(g, 157 + i * 4, -140, 157 + i * 4, -132, '#05060a55', 0.8)
  for (let x of [146, 476]) {
    box(g, x, -144, 18, 16, metal(g, -144, 16), 3)
    line(g, x + 3, -143, x + 3, -128, '#232729', 1)
  }
  for (let x of [116, 524]) {
    circle(g, x, -104, 5.3, p[3])
    circle(g, x, -104.6, 4.1, metal(g, -109, 9))
    line(g, x - 2, -103, x + 2, -106, '#30393f', 1.25)
  }
  if (!blank) paintBodyHeader(g, m, images)
  box(g, 103, -27, 434, 65, '#ffffff7c', 26)
  box(g, 103, -29, 434, 64, lin(g, 0, -29, 0, 35, p[4], p[3], p[1], p[0]), 26)
  box(g, 109, -24, 422, 53, lin(g, 0, -24, 0, 29, '#080b0c', '#192023', '#394345', '#0c1012'), 22)
  box(g, 119, -19, 402, 42, '#040709', 18)
  box(g, 134, -13, 372, 29, lin(g, 0, -13, 0, 16, '#0e1114', '#464b4c', '#2c3234', '#121518', '#080b0d'), 11)
  grain(g, 1, 143, -11, 354, 24, 0.48)
  for (let x of [130, 484]) {
    box(g, x, -14, 26, 30, metal(g, -14, 30), 6)
    for (let i = 0; i < 3; i++) box(g, x + 5 + i * 6, -14, 3, 30, '#11171b', 1)
  }
  for (let x of [83, 557]) {
    box(g, x - 7, -10, 14, 29, p[3], 7)
    box(g, x - 6, -9, 12, 25, p[2], 6)
    for (let y = 0; y < 3; y++) line(g, x - 4, -3 + y * 5, x + 4, -3 + y * 5, p[4], 1)
  }
  for (let i = 0; i < 14; i++) {
    let x = 107 + i * 8.1
    box(g, x, 112, 4.4, 29, '#ffffff60', 2)
    box(g, x, 110, 4.4, 29, p[4], 2)
    box(g, x + 0.65, 111, 2.8, 25, '#0b1112a0', 1.4)
  }
  line(g, 239, 109, 239, 140, '#00000031')
  line(g, 240, 109, 240, 140, '#ffffff47')
  label(g, L.seal, 259, 118, 15, 119, p[5], 750, 'left')
  label(g, L.subtitle, 259, 135, 9, 119, p[5], 500, 'left')
  box(g, 394, 115, 29, 17, '#ffffff80', 9)
  box(g, 394, 114, 29, 17, p[4], 9)
  box(g, 396, 116, 25, 13, '#121819', 7)
  return b
}
// 排版：测量完整候选行；过长的词按字素拆分。保留显式空行与中英文标点。
const segment =
  typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
function wrap(text, width, measure, emit) {
  let left = /[（【《“‘「『(\[]$/u,
    right = /^[、。！？，；：）】》”’」』,.:;!?%)\]]/u
  for (let block of text.replace(/\r\n?/g, '\n').split('\n')) {
    let row = ''
    function put(tok) {
      if (row && measure(row + tok) > width) {
        let tail = Array.from(row),
          c = tail.pop()
        if (tail.length && (left.test(c) || right.test(tok)) && measure(c + tok) <= width) {
          emit(tail.join(''))
          row = c
        } else {
          emit(row)
          row = ''
        }
      }
      row += tok
    }
    if (segment && /[\u0300-\u036f\u200d\ufe0f\u{1f1e6}-\u{1faff}]/u.test(block)) {
      for (let item of segment.segment(block)) {
        let s = item.segment
        if (row && measure(row + s) > width) {
          emit(row)
          row = ''
        }
        row += s
      }
    } else
      for (let tok of block.match(/[A-Za-z0-9_]+|./gu) || []) {
        if (tok.length > 32 || measure(tok) > width) {
          for (let c of tok) put(c)
        } else put(tok)
      }
    emit(row)
  }
}
function layout(m) {
  let probe = canvas(2),
    g = ctx(probe),
    pages = [[]],
    y = 79,
    all = [],
    styles = [
      [29, 39, 750, sans],
      [18, 28, 550, mono],
      [22, 31, 500, mono],
      [22, 32, 700, mono],
    ]
  try {
    m.f.forEach((v, i) => {
      if (!v) return
      let [n, h, w, f] = styles[i]
      type(g, n, w, f)
      let first = true,
        measure = (s) => g.measureText(s).width
      let emit = (s) => {
        let gap = first && y > 79 ? (i === 2 || i === 3 ? 20 : 5) : 0
        if (y + gap + h > 466) {
          pages.push([])
          y = 79
          gap = 0
        }
        y += gap
        let row = { s, i, n, h, w, f, y: y + h / 2, rule: gap >= 20, width: measure(s) }
        pages.at(-1).push(row)
        all.push(row)
        first = false
        y += h
      }
      wrap(v.replace(/\t/g, '    '), 348, measure, emit)
    })
  } finally {
    free(probe)
  }
  return { pages, all }
}
function dash(g, y, c) {
  g.save()
  g.setLineDash([6, 5])
  line(g, 26, y, 374, y, c, 1.35)
  g.restore()
}
function sheet(S, index, back) {
  let { m, images, doc } = S,
    b = canvas(800, 1144),
    g = ctx(b),
    p = papers[m.j],
    L = m.labels
  g.scale(2, 2)
  box(g, 0, 0, 400, 572, lin(g, 0, 0, 400, 0, p[1], p[0], p[0], p[0], p[1]))
  box(g, 0, 0, 400, 572, p[0] + 'b0')
  photo(g, images.paper, 0, 0, 400, 572, back ? 0.45 : 0.21)
  grain(g, 5 + m.j, 0, 0, 400, 572, 0.86)
  if (back) {
    fade(g, 0.055, () => {
      g.translate(400, 0)
      g.scale(-1, 1)
      g.drawImage(page(S, index, false), 0, 0, 400, 572)
    })
    fade(g, 0.18, () => {
      for (let j = -1; j <= 6; j++)
        for (let i = -1; i < 5; i++)
          at(g, i * 108 + (j % 2 ? 54 : 0), j * 110 + 12, -0.47, () => {
            emblem(g, m, images.emblem, 0, -5, 22, p[3])
            label(g, L.seal, 0, 29, 10, 90, p[3], 600)
          })
    })
    at(g, 200, 286, -0.12, () => {
      round(g, -118, -48, 236, 96, 9)
      fill(g, p[0] + 'ed')
      stroke(g, p[3], 2)
      round(g, -113, -43, 226, 86, 6)
      stroke(g, p[3], 1)
      label(g, L.stamp, 0, -14, 27, 198, p[3], 750)
      label(g, notice, 0, 18, 15, 209, p[3], 600, 'center', sans)
    })
    label(g, L.header, 200, 519, 16, 320, p[2], 600)
    label(g, index + 1 + ' / ' + doc.pages.length, 200, 543, 14, 100, p[2])
    return b
  }
  let has = m.badge !== 'none' || images.emblem
  if (has) emblem(g, m, images.emblem, 48, 42, 20, p[2])
  label(g, L.header, has ? 80 : 26, 41, 18, has ? 178 : 226, p[2], 700, 'left')
  if (L.stamp)
    at(g, 321, 42, -0.055, () => {
      round(g, -52, -16, 104, 32, 3)
      stroke(g, p[3], 1.8)
      label(g, L.stamp, 0, 0, 16, 94, p[3], 750)
    })
  line(g, 26, 70, 374, 70, p[2], 2)
  for (let row of doc.pages[index]) {
    let { s, i, n, y, h, w, f, rule } = row
    if (rule) dash(g, y - h / 2 - 10, p[2] + 'be')
    label(g, s, i < 2 ? 200 : 26, y, n, 348, p[2], w, i < 2 ? 'center' : 'left', f)
  }
  // 无编码的装饰条纹和不可覆盖的演示声明。
  dash(g, 477, p[2])
  let r = rng(862 + index),
    x = 27
  while (x < 241) {
    let a = 1 + floor(r() * 5)
    box(g, x, 491, a, 26 + r() * 4, p[2])
    x += a + 1 + floor(r() * 4)
  }
  label(g, L.seal, 313, 498, 14, 117, p[2], 700)
  label(g, index + 1 + ' / ' + doc.pages.length, 313, 516, 14, 117, p[2])
  label(g, notice, 200, 544, 16, 344, p[3], 700, 'center', sans)
  for (let j = 0; j < 572; j += 2) box(g, 16, j, 368, 0.36, j % 8 ? '#fffefa12' : '#ffffff25')
  for (let i = 0; i < 800; i++) box(g, r() * 400, r() * 572, 0.25 + r() * 0.78, 0.25 + r() * 0.68, '#fffefa78')
  return b
}
function page(S, index, back = false) {
  let k = index + ':' + back,
    cache = S.cache
  if (cache.has(k)) {
    let b = cache.get(k)
    cache.delete(k)
    cache.set(k, b)
    return b
  }
  let b = sheet(S, index, back)
  cache.set(k, b)
  if (cache.size > 5) {
    let key = cache.keys().next().value
    free(cache.get(key))
    cache.delete(key)
  }
  return b
}
export function preparePlates(props) {
  const m = story(props)
  return { body: shell(m, {}, props.plateScale || 1.25, !!props.blank), paper: tile(5 + m.j), button: tile(0) }
}
function plates(m, images, doc, scale = 1.25) {
  return { m, images, doc, body: shell(m, images, scale), cache: new Map() }
}
function release(S) {
  if (S) {
    free(S.body)
    S.cache.forEach(free)
    S.cache.clear()
  }
}
/* ═════ 三、Physics Stage：固定摄影机、固定机座、运动材料 ═════
世界宽 640、高 768，出纸线 y=520。从挂载起预留全部行程。舞台尺寸、机身局部矩阵、按键及刀口均不接收走纸进度。bounds 仅用于热区和局部着色。
L 为绝对走纸量；材料坐标 s=j*572+y，距孔口 u=L-s。非卷边区屏幕纵坐标恒为 520-.76*u。超过一页的纸收卷在远端，当前纸面从 src 开始；永不移动机座或缩放相机。 */
const H = 768,
  Y = 520,
  P = 572
function feedAt(u, N) {
  let travel = N * P - 16
  return 16 + travel * (u - (0.18 * sin(T * 18 * N * u)) / (T * 18 * N))
}
function pose(L, N, d, o, a, f) {
  let B = min(P, L),
    src = L - B,
    roll = ((46 * src) / (P * max(1, N - 1))) * (1 - d),
    C = cos(PI * f),
    S = sin(PI * f),
    R = 125 + 115 * o,
    A = -0.115 + 0.101 * o
  function row(v) {
    let u = B - v,
      n = u / B,
      k = max(0, 1 - v / 32) ** 2 * min(1, u / 80),
      x = 320 + 95 * a * n * (1.35 - 0.35 * n) + 3 * k,
      y = Y - 0.76 * u + 6 * k - 15 * abs(a) * n,
      r = 152 - 3 * k + 4 * abs(a) * sin(PI * n),
      s = -16 * a * n
    let w = R * max(0.009, abs(C)) * (1 + 0.085 * S * (2 * n - 1)),
      dy = ((v - 286) * R) / 200
    return {
      x: mix(x, 260 + 60 * o - A * dy + S * 34 * sin(PI * n), d),
      y: mix(y, 246 + 138 * o + dy, d),
      r: mix(r, w, d),
      s: mix(s, w * A, d),
    }
  }
  return { row, B, src, roll, d, o, a, f, L }
}
// 仿射带按材料页界精确切分。不加大目标高度，不用屏幕位置重算 UV。平直段一次原比例取样。
function bands(M, index, emit) {
  let { B, d, a, f, src, row } = M,
    base = d ? index * P : src
  for (let v = 0; v < B - 1e-7;) {
    let u = base + v,
      j = floor((u + 1e-7) / P),
      y = max(0, u - j * P),
      step = a || (d > 0 && d < 1) || abs(sin(PI * f)) > 0.00001 ? 4 : !d && v < 32 ? min(4, 32 - v) : P,
      h = min(step, B - v, P - y)
    if (!(h > 0)) throw Error('band')
    let q = row(v),
      z = row(v + h),
      r = (q.r + z.r) / 2,
      s = (q.s + z.s) / 2
    emit(j, y, h, r / 200, s / 200, (z.x - q.x) / h, (z.y - q.y) / h, q.x - r, q.y - s)
    v += h
  }
}
function shadow(g, x, y, w, h, alpha) {
  g.save()
  g.translate(x, y)
  g.scale(w, h)
  circle(
    g,
    0,
    0,
    1,
    rad(g, 0, 0, 1, 'rgba(5,12,13,' + alpha + ')', 'rgba(5,12,13,' + alpha * 0.65 + ')', '#05090a00'),
  )
  g.restore()
}
// 自检时在实际绘制调用所在的坐标系内采样，不从 pose 重新推测视口坐标。
function mark(g, trace, key, x, y) {
  if (!trace) return
  let t = g.getTransform()
  trace[key] = [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f]
}
function machine(g, S, press, tilt, busy, phase, tr) {
  let p = cases[S.m.k]
  shadow(g, 322, Y + 167, 309, 75, 0.32)
  shadow(g, 317, Y + 195, 267, 31, 0.49)
  shadow(g, 317, Y + 128, 288, 100, 0.35)
  g.save()
  g.translate(0, Y)
  g.drawImage(S.body, 0, -180, 640, 400)
  if (S.blankBody) paintBodyHeader(g, S.m, S.images)
  mark(g, tr, 'body', 157, -168)
  mark(g, tr, 'base', 446, 207)
  mark(g, tr, 'roller', 143, 0)
  mark(g, tr, 'inlet', 152, -136)
  round(g, 92, -154, 456, 223, 65)
  clip(g, () => {
    let x = 213 + tilt * 121
    box(
      g,
      90,
      -154,
      462,
      128,
      lin(
        g,
        x - 102,
        -127,
        x + 98,
        -55,
        '#ffffff00',
        '#ffffff06',
        S.m.k === 2 ? '#ffffff63' : '#ffffff28',
        '#ffffff08',
        '#ffffff00',
      ),
    )
    line(g, 119, 53, 521, 53, lin(g, x - 88, 0, x + 123, 0, '#ffffff00', '#ffffffad', '#ffffff00'), 1.3)
  })
  let light = busy ? '#ffba43' : '#47ffb0'
  fade(g, busy ? 0.65 + 0.28 * cos(43 * phase) : 0.66, () =>
    circle(g, 408, 122, 22, rad(g, 408, 122, 22, light + 'ad', light + '27', light + '00')),
  )
  box(g, 401, 119, 15, 6, light, 3)
  box(g, 403, 119, 10, 1.8, '#feffffdb', 1)
  // 按压只改变键面反射，不再移动键帽坐标。
  let x = 492,
    y = 119
  oval(g, x, 122, 51, 46, lin(g, 0, 77, 0, 168, p[4], p[3], p[0]))
  oval(g, x, 121, 47.5, 43, '#11171a')
  oval(g, x, 124, 43, 38, lin(g, 450, 0, 534, 0, p[7], p[6], p[7]))
  oval(g, x, y - 3, 43, 38, lin(g, 0, y - 41, 0, y + 36, p[6], p[7]))
  stroke(g, '#ffffff70', 1.4)
  oval(g, x, y - 4, 39, 34, lin(g, x - 19 + tilt * 12, y - 34, x + 17, y + 30, p[6], p[6], p[7]))
  clip(g, () => {
    grain(g, 0, 448, y - 42, 88, 82, 0.75)
    if (press) box(g, 448, y - 42, 88, 82, '#15100f42')
  })
  at(g, x, y - 3, 0, () => {
    mark(g, tr, 'button', 0, 0)
    g.lineJoin = 'round'
    g.lineCap = 'round'
    let c = p[8]
    line(g, -12, -11, 12, -11, c, 3.2)
    line(g, 0, -4, 0, 13, c, 3.8)
    g.beginPath()
    g.moveTo(-9, 5)
    g.lineTo(0, 14)
    g.lineTo(9, 5)
    stroke(g, c, 3.6)
  })
  g.restore()
}
function cutter(g, tr) {
  g.save()
  g.translate(0, Y)
  mark(g, tr, 'slot', 320, 0)
  let c = metal(g, -1, 12)
  for (let j = 0; j < 56; j++) {
    let x = 152 + j * 6
    g.beginPath()
    g.moveTo(x, 8)
    g.lineTo(x + 3, j % 2 ? -0.4 : -1.5)
    g.lineTo(x + 6, 8)
    g.closePath()
    fill(g, c)
    line(g, x, 8, x + 3, 0.2, '#fcfffec4', 0.84)
  }
  box(g, 143, 7, 354, 8, metal(g, 7, 8), 3)
  box(g, 148, 15, 344, 3, '#030609', 1.5)
  g.restore()
}
function outline(g, M) {
  let { row, B, d, a, f, roll } = M
  g.beginPath()
  let l = row(0)
  g.moveTo(l.x - l.r, l.y - l.s - roll)
  for (let i = 1; i <= 100; i++) {
    let u = i / 50 - 1
    g.lineTo(l.x + l.r * u, l.y + l.s * u - roll + (i % 2) * (1.2 + 0.8 * d))
  }
  for (let i = 0; i <= 32; i++) {
    let q = row((B * i) / 32)
    g.lineTo(q.x + q.r, q.y + q.s)
  }
  let q = row(B)
  for (let i = 0; i <= 100; i++) {
    let u = 1 - i / 50,
      j = f > 0.5 ? 100 - i : i,
      tear = unit(abs(a) * 1.6 - (1 - u * Math.sign(a)) * 0.65) * (1 - d)
    g.lineTo(q.x + q.r * u, q.y + q.s * u - (i % 2) * (2.8 + 1.35 * sin(j * 2.74)) * max(d, tear) - tear * 9)
  }
  for (let i = 31; i >= 0; i--) {
    let q = row((B * i) / 32)
    g.lineTo(q.x - q.r, q.y - q.s)
  }
  g.closePath()
}
function bounds(M) {
  let x = Infinity,
    y = x,
    X = -x,
    Y = -x
  for (let i = 0; i <= 48; i++) {
    let q = M.row((M.B * i) / 48)
    x = min(x, q.x - q.r)
    X = max(X, q.x + q.r)
    y = min(y, q.y - abs(q.s) - (i ? 0 : M.roll))
    Y = max(Y, q.y + abs(q.s))
  }
  return { x, y, w: X - x, h: Y - y }
}
function ribbon(g, S, M, index, tilt, tr) {
  let { B, d, o, a, f, row, roll } = M,
    back = f > 0.5,
    p = papers[S.m.j],
    b = bounds(M),
    head = row(0)
  g.save()
  g.translate(4 + 5 * a, 5 + d * 6)
  outline(g, M)
  g.shadowColor = '#080e14a8'
  g.shadowBlur = 14 + 9 * d
  fill(g, '#1a141833')
  g.restore()
  g.save()
  g.translate(0, 1.5)
  outline(g, M)
  fill(g, p[1])
  g.restore()
  outline(g, M)
  fill(g, p[0])
  mark(g, tr, 'tip', head.x, head.y - roll)
  clip(g, () => {
    // 已印的远端逐渐收卷，卷背有纸层与高光。读页直接取原始图板。
    if (roll > 0.001) {
      at(g, head.x, head.y, Math.atan2(head.s, head.r), () => {
        box(
          g,
          -210,
          -roll - 3,
          420,
          roll + 6,
          lin(g, 0, -roll, 0, 0, p[1], p[0], '#fffef7', p[0], p[1], '#9d927a'),
        )
        grain(g, 5 + S.m.j, -190, -roll, 380, roll, 0.7)
        for (let j = 2; j < roll; j += 4) line(g, -166, -j, 166, -j, '#6d4c261a', 0.6)
      })
    }
    bands(M, index, (j, y, h, A, Bx, C, D, X, F) => {
      let im = page(S, j, back)
      g.save()
      g.transform(A, Bx, C, D, X, F)
      g.drawImage(im, 0, 2 * y, 800, 2 * h, 0, 0, 400, h)
      if (tr) {
        let s = j * P + y
        tr.pieces.push([s, h])
        mark(g, tr, 'root', 200, h)
        for (let [key, v] of [
          ['ink', 98.5],
          ['line', 186.5],
        ])
          if (s <= v && v < s + h) mark(g, tr, key, 200, v - s)
      }
      g.restore()
    })
    let x = b.x,
      y = b.y,
      w = b.w,
      h = b.h
    box(
      g,
      x - 1,
      y - 1,
      w + 2,
      h + 2,
      lin(g, x, y, x + w, y, '#58442e31', '#ffffff15', '#ffffff00', '#b28c5c0a', '#ffffff22', '#44271928'),
    )
    let center = x + w * (0.42 + tilt * 0.29 + 0.2 * a + 0.38 * sin(f * PI))
    box(
      g,
      x - 1,
      y - 1,
      w + 2,
      h + 2,
      lin(
        g,
        center - w * 0.33,
        y,
        center + w * 0.31,
        y + h * 0.12,
        '#ffffff00',
        '#ffffff05',
        '#ffffff39',
        '#ffffff04',
        '#ffffff00',
      ),
    )
    if (d < 1)
      fade(g, 1 - d, () => {
        box(
          g,
          x - 3,
          y - 2,
          w + 6,
          44,
          lin(g, 0, y, 0, y + 42, '#59412e47', '#fffdec90', '#ffffff19', '#10161700'),
        )
        box(
          g,
          x - 2,
          y + h - 34,
          w + 4,
          36,
          lin(g, 0, y + h - 34, 0, y + h, '#1b1c1300', '#16131115', '#150d0949'),
        )
        if (abs(a) > 0.02)
          fade(g, abs(a), () =>
            box(
              g,
              x,
              y,
              w,
              h,
              lin(
                g,
                x + w / 2 - 25 * a,
                y + h - 83,
                x + w / 2 + 52 * a,
                y + h,
                '#00000000',
                '#50352234',
                '#fffffed0',
                '#34241924',
                '#00000000',
              ),
            ),
          )
      })
    if (abs(sin(PI * f)) > 0.01) fade(g, sin(PI * f), () => box(g, x, y, w, h, '#64432852'))
    if (d > 0.6 && o > 0.8) {
      let z = row(B),
        X = z.x + z.r,
        Z = z.y + z.s
      g.beginPath()
      g.moveTo(X - 36, Z + 1)
      g.quadraticCurveTo(X - 9, Z - 6, X, Z - 36)
      g.lineTo(X + 2, Z)
      g.closePath()
      fill(g, lin(g, X - 21, Z - 21, X, Z, '#4e3a2131', '#fffef2', '#b2a184'))
    }
  })
  outline(g, M)
  stroke(g, '#70522f42', 0.8)
}
function paintStage(g, S, M, index, press, tilt, busy, tr) {
  g.clearRect(0, 0, 640, H)
  machine(g, S, press, tilt, busy, M.L / P, tr)
  if (M.d === 0) {
    ribbon(g, S, M, index, tilt, tr)
    cutter(g, tr)
  } else {
    cutter(g, tr)
    if (M.o > 0) fade(g, M.o * M.d * 0.23, () => box(g, 0, 0, 640, H, '#071719'))
    ribbon(g, S, M, index, tilt, tr)
  }
}
/* 固定占位，所有控制在画布之后。打印不改变父层高度、CSS 比例、滚动位置或画布分辨率。 */
const css = `:host{display:block;max-width:680px;width:100%;margin:auto;min-width:0;font:14px/1.55 system-ui,'PingFang SC',sans-serif;overflow-wrap:anywhere;overflow-anchor:none}*{box-sizing:border-box;min-width:0;touch-action:pan-y}article{--fg:#253633;--dim:#4f6059;--accent:#214e46;--inv:#fcfaf4;--line:#48544845;color:var(--fg);isolation:isolate}article.dark{--fg:#f0efe4;--dim:#b8c5bd;--accent:#bce4d0;--inv:#152523;--line:#d4e9dd47}.area{position:relative;width:100%;aspect-ratio:640/768;isolation:isolate;user-select:none;-webkit-user-select:none;overflow-anchor:none}.area:before{position:absolute;inset:2% 0;content:'';background:radial-gradient(ellipse at 49% 60%,#ad9e8021,transparent 70%);pointer-events:none}.dark .area:before{background:radial-gradient(ellipse at 46% 62%,#93bba41c,transparent 69%)}.quiet .area:before{display:none}.stream .area{max-width:460px;margin:auto}canvas{position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none}button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--line);background:transparent;border-radius:18px;padding:6px 13px;line-height:1.5;min-height:34px}.hit{position:absolute;background:transparent;padding:0;border:0;touch-action:none;min-height:0;-webkit-tap-highlight-color:transparent}.feed{border-radius:50%;left:68.75%;width:16.25%;top:77.083333%;height:12.5%}.strip{cursor:grab}.strip:active{cursor:grabbing}.hit:focus-visible{outline:2px solid #db702d;outline-offset:3px}.actions{display:flex;flex-wrap:wrap;gap:7px;justify-content:center;align-items:center;font-size:13px}.actions button:hover{border-color:var(--accent)}.actions .primary{color:var(--inv);background:var(--accent);min-width:108px}.actions button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.actions button:disabled{opacity:.45;cursor:default}.hint,.notice{font-size:12px;text-align:center;color:var(--dim);margin:5px 0 9px;min-height:1.55em}.notice{font-size:11px;letter-spacing:.05em}.quiet .hint{margin-top:0}.quiet .actions button{font-size:12px;padding:5px 10px}.stream .actions{gap:5px}.stream .actions button{padding:4px 10px}.page{font:12px monospace}.copy{user-select:text;white-space:pre-wrap;overflow-wrap:anywhere;padding:6px 4%;font:16px/1.85 system-ui,sans-serif}.copy h3{margin:.3em 0;font-size:1.13em}.copy p,.copy section{margin:.5em 0}.copy small{color:var(--dim)}details{margin:6px 0}summary{cursor:pointer;text-align:center;font-size:12px;color:var(--dim)}[hidden]{display:none!important}`
// 仅自检实例替换时间源；走相同的 mount、实体按键、advance、draw 和合成路径。
const testClocks = new WeakMap()
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  let clock = testClocks.get(root),
    host = document.createElement('div')
  host.style.cssText = 'display:block;width:100%;max-width:680px;margin:auto;min-width:0;overflow-anchor:none'
  root.append(host)
  let sh = host.attachShadow({ mode: 'open' }),
    style = document.createElement('style'),
    boxEl = document.createElement('article')
  style.textContent = css
  sh.append(style, boxEl)
  boxEl.lang = 'zh-CN'
  boxEl.setAttribute('aria-label', '互动热敏打印机与独立纸片')
  let p = {},
    m,
    st = {},
    phys,
    S,
    doc,
    area,
    cv,
    g,
    M,
    feed,
    strip,
    hint,
    tools,
    primary,
    prev,
    next,
    first,
    pg,
    fold,
    detail,
    copy,
    reset,
    dead = false,
    live = false,
    active = false,
    dirty = true,
    ro,
    io,
    raf = 0,
    last = 0,
    job = null,
    drag = null,
    goal = 0,
    speed = 0,
    tilt = 0,
    press = 0,
    images = {},
    leases = {},
    generation = 0,
    loaded = false,
    bindings = [],
    rendered = false
  let media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const reduce = () => !!p.reducedMotion || (!clock && !!media?.matches),
    ready = () => !dead && !p.plain && live && !document.hidden,
    count = () => doc?.pages.length || 1
  function el(parent, tag, cls = '', s = '') {
    let e = document.createElement(tag)
    e.className = cls
    e.textContent = s
    parent.append(e)
    return e
  }
  function listen(e, k, fn) {
    e.addEventListener(k, fn)
    bindings.push(() => e.removeEventListener(k, fn))
  }
  function unbind() {
    bindings.splice(0).forEach((fn) => fn())
  }
  function btn(par, cls, name, fn) {
    let b = el(par, 'button', cls, name)
    b.type = 'button'
    if (fn) listen(b, 'click', fn)
    return b
  }
  function text() {
    copy.replaceChildren()
    let [title, code, body, note] = m.f
    el(copy, 'small', '', m.labels.header)
    if (title) el(copy, 'h3', '', title)
    if (code) el(copy, 'p', '', code)
    if (body) {
      let section = el(copy, 'section', '', body)
      section.setAttribute('aria-label', '条目明细')
    }
    if (note) {
      let e = el(copy, 'p', '', note)
      e.setAttribute('aria-label', '合计或备注')
    }
    el(copy, 'small', '', [m.labels.stamp, m.labels.seal, notice].filter(Boolean).join(' · '))
  }
  function build() {
    unbind()
    boxEl.replaceChildren()
    area = feed = strip = hint = tools = primary = prev = next = pg = first = fold = reset = detail = null
    if (p.plain) {
      copy = el(boxEl, 'div', 'copy')
      text()
      return
    }
    area = el(boxEl, 'div', 'area')
    area.setAttribute('role', 'group')
    area.setAttribute('aria-label', '按键出纸，横拖或点击纸带撕下。方向键翻页与翻面，Esc 收起。')
    feed = btn(area, 'hit feed', '')
    strip = btn(area, 'hit strip', '')
    for (let b of [feed, strip]) {
      listen(b, 'pointerdown', down)
      listen(b, 'pointermove', move)
      listen(b, 'pointerup', up)
      listen(b, 'pointercancel', cancel)
      listen(b, 'lostpointercapture', cancel)
      listen(b, 'click', (e) => {
        if (e.detail === 0 && !drag) trigger()
      })
    }
    listen(area, 'pointermove', hover)
    listen(area, 'pointerleave', leaveArea)
    listen(boxEl, 'keydown', keysDown)
    hint = el(boxEl, 'p', 'hint')
    hint.setAttribute('role', 'status')
    tools = el(boxEl, 'div', 'actions')
    primary = btn(tools, 'primary', '打印', trigger)
    first = btn(tools, 'first', '首页', () => go(0))
    prev = btn(tools, 'prev', '上一页', () => go(st.page - 1))
    pg = el(tools, 'span', 'page')
    next = btn(tools, 'next', '下一页', () => go(st.page + 1))
    fold = btn(tools, 'fold', '收起', close)
    reset = btn(tools, 'reset', '复位', resetAction)
    detail = el(boxEl, 'details')
    el(detail, 'summary', '', '展开可复制原文')
    copy = el(detail, 'div', 'copy')
    text()
    el(boxEl, 'p', 'notice', notice)
  }
  function normalize(s = {}) {
    s = s || {}
    let torn = !!(s.torn || s.open || s.read),
      open = !!s.open && torn
    return {
      printed: !!s.printed || torn,
      torn,
      open,
      read: !!s.read || open,
      page: torn ? clamp(floor(Number(s.page) || 0), 0, doc ? count() - 1 : 1e9) : 0,
      back: torn && !!s.back,
    }
  }
  function target(s) {
    return {
      L: s.printed ? P * count() : 16,
      d: +s.torn,
      o: +s.open,
      a: 0,
      f: s.open ? +s.back : 0,
      index: s.page,
    }
  }
  function phase() {
    return p.plain
      ? 'plain'
      : job || drag
        ? 'operating'
        : st.open
          ? 'open'
          : st.torn
            ? 'reclosed'
            : st.printed
              ? 'printed'
              : 'initial'
  }
  function sync() {
    if (dead) return
    boxEl.className = (p.dark ? 'dark ' : '') + (['quiet', 'stream'].includes(p.mode) ? p.mode : 'book')
    boxEl.dataset.phase = phase()
    boxEl.dataset.reduced = String(reduce())
    if (p.plain) return
    let printing = job?.action === 'print',
      block = !!job && !printing,
      reading = st.open,
      more = reading && count() > 1
    let act = printing
      ? '完成出纸'
      : !st.printed
        ? '开始打印'
        : !st.torn
          ? '撕下阅读'
          : !reading
            ? '重新打开'
            : st.back
              ? '看正面'
              : '翻到背面'
    let msg = printing
      ? '逐行出纸中 · 点击快进'
      : block
        ? '操作中…'
        : !st.printed
          ? '按下机身按键 · 开始打印'
          : !st.torn
            ? '横向拉纸撕下，或点纸快撕' + (count() > 1 ? ' · ' + count() + ' 页' : '')
            : !reading
              ? '已读 · 点击独立纸片重新打开'
              : (st.back ? '背面' : '正面') + ' · 点纸翻面' + (more ? '，左右滑动翻页' : '')
    if (hint.textContent !== msg) hint.textContent = msg
    primary.textContent = act
    primary.disabled = block
    feed.hidden = st.printed && !printing
    strip.hidden = !st.printed || block
    feed.setAttribute('aria-label', act)
    strip.setAttribute('aria-label', act)
    strip.setAttribute('aria-expanded', String(reading))
    first.hidden = prev.hidden = next.hidden = pg.hidden = !more
    first.disabled = prev.disabled = st.page < 1 || block
    next.disabled = st.page >= count() - 1 || block
    pg.textContent = st.page + 1 + ' / ' + count()
    fold.hidden = !reading
    fold.disabled = block
    reset.disabled = !st.printed && !job
    detail.hidden = !reading
    if (!reading) detail.open = false
    if (cv)
      cv.setAttribute('aria-label', (m.f[0] || '热敏小票') + '，' + names[m.k] + '，' + stocks[m.j] + '，' + msg)
  }
  function tell(action) {
    if (typeof p.onStateChange === 'function' && !dead) p.onStateChange({ ...st, action })
  }
  function stop() {
    if (raf) frames.cancelAnimationFrame(raf)
    raf = last = 0
  }
  function flush() {
    generation++
    for (let lease of Object.values(leases)) lease.release()
    leases = {}
    images = {}
    loaded = false
  }
  function clear() {
    release(S)
    S = null
    dirty = true
  }
  function releaseAll() {
    flush()
    clear()
    doc = null
    if (cv) {
      free(cv)
      cv.remove()
    }
    cv = g = M = null
    rendered = false
    if (active) {
      active = false
      leave()
    }
  }
  function load() {
    if (loaded) return
    loaded = true
    let token = ++generation
    for (let k of slots) {
      let src = p.textures?.[k]
      if (!src) continue
      let lease = (leases[k] = acquire(src))
      lease.p.then((im) => {
        if (dead || token !== generation || !im) return
        images[k] = im
        dirty = true
        wake()
      })
    }
  }
  function ensure() {
    if (!active) {
      active = true
      clients++
    }
    if (!cv) {
      cv = canvas(1)
      cv.setAttribute('role', 'img')
      area.prepend(cv)
      g = ctx(cv, !!clock)
    }
    load()
    if (!doc) {
      doc = layout(m)
      st = normalize(st)
      phys = target(st)
    }
    if (dirty || !S) {
      clear()
      if (p.prepared) {
        S = { m, images, doc, body: p.prepared.body, blankBody: !!p.prepared.blankBody, cache: new Map() }
        tiles.set(5 + m.j, p.prepared.paper)
        tiles.set(0, p.prepared.button)
        p.prepared = null
      } else S = plates(m, images, doc, p.plateScale || 1.25)
      dirty = false
      sync()
    }
  }
  function hit(b, x, y, w, h) {
    let f = b.style
    f.left = x / 6.4 + '%'
    f.top = (100 * y) / H + '%'
    f.width = w / 6.4 + '%'
    f.height = (100 * h) / H + '%'
  }
  function draw() {
    if (!ready() || !area) return
    let width = area.getBoundingClientRect().width
    if (!(width > 0)) return
    ensure()
    let { L, d, o, a, f, index } = phys
    M = pose(L, count(), d, o, a, f)
    let ratio = clamp(window.devicePixelRatio || 1, 1, 2),
      W = iround(width * ratio),
      D = iround((W * H) / 640)
    if (W < 2 || D < 2) return
    if (cv.width !== W) cv.width = W
    if (cv.height !== D) cv.height = D
    g.setTransform(W / 640, 0, 0, D / H, 0, 0)
    let tr = clock ? { pieces: [], L } : null
    paintStage(g, S, M, index, press, tilt, job?.action === 'print', tr)
    if (!strip.hidden) {
      let b = bounds(M)
      hit(strip, b.x + 4, b.y + 4, max(5, b.w - 8), max(5, b.h - 8))
    }
    rendered = true
    if (clock) {
      clock.trace = tr
      clock.doc = doc
    }
  }
  function fault(err) {
    stop()
    drop()
    job = null
    releaseAll()
    if (clock) throw err
    console.error(err)
    p = { ...p, plain: true }
    build()
    sync()
    el(boxEl, 'p', 'notice', '画布不可用，已改为文字：' + err.message)
  }
  function complete() {
    let j = job
    if (!j) return
    job = null
    st = j.next
    phys = target(st)
    goal = speed = press = 0
    sync()
    draw()
    if (j.focus && !clock) {
      let node = st.printed ? strip : feed
      node.focus({ preventScroll: true })
    }
    tell(j.action)
  }
  function advance(dt) {
    if (!job) return
    let j = job
    j.elapsed += dt
    let u = reduce() ? 1 : unit(j.elapsed / j.duration),
      q = E(u),
      b = j.from,
      z = j.to
    if (u >= 1 - 1e-10) {
      complete()
      return
    }
    if (j.action === 'print') {
      phys.L = feedAt(u, count())
      return
    }
    for (let key of ['L', 'd', 'o', 'a', 'f']) phys[key] = mix(b[key], z[key], q)
    if (j.action === 'tear') {
      phys.a = b.a * (1 - q)
      phys.index = z.index
    }
    if (j.action === 'page') {
      let h = sin(u * PI)
      phys.f = b.f + (b.f === 1 ? -1 : 1) * 0.48 * h
      phys.index = u < 0.5 ? b.index : z.index
    }
  }
  function frame(ts, manual) {
    raf = 0
    if (!ready()) return
    let dt = manual ?? (last ? clamp((ts - last) / 1000, 0, 0.065) : 0)
    last = ts
    try {
      if (job) {
        advance(dt)
        if (!ready()) return
      } else if (!reduce()) {
        for (let i = 0, n = ceil(dt * 120); i < n; i++) {
          speed += (((goal - phys.a) * 360 - 31 * speed) * dt) / n
          phys.a = clamp(phys.a + (speed * dt) / n, -1, 1)
        }
        if (abs(phys.a - goal) < 0.001 && abs(speed) < 0.012) {
          phys.a = goal
          speed = 0
        }
      } else {
        phys.a = goal
        speed = 0
      }
      draw()
    } catch (e) {
      fault(e)
      return
    }
    if (!clock && !raf && ready() && (job || phys.a !== goal || speed)) raf = frames.requestAnimationFrame(frame)
    else if (!raf) last = 0
  }
  function wake() {
    if (!ready()) return
    stop()
    frame(performance.now(), 0)
  }
  function start(action, state, duration) {
    if (!ready() || job || drag || !rendered) return
    let next = normalize(state)
    job = {
      action,
      next,
      from: { ...phys },
      to: target(next),
      elapsed: 0,
      duration,
      focus: sh.activeElement === strip || sh.activeElement === feed,
    }
    goal = speed = 0
    sync()
    wake()
  }
  function trigger() {
    if (!ready() || drag || !rendered) return
    if (job) {
      if (job.action === 'print') {
        job.elapsed = job.duration
        wake()
      }
      return
    }
    if (!st.printed) start('print', { printed: true }, min(12, 2.55 + 1.63 * (count() - 1)))
    else if (!st.torn) tear()
    else if (!st.open) start('reopen', { ...st, open: true }, 0.38)
    else start('flip', { ...st, back: !st.back }, 0.46)
  }
  function tear() {
    start('tear', { printed: true, torn: true, open: true, read: true, page: count() - 1 }, 0.46)
  }
  function go(n) {
    if (!st.open || n < 0 || n >= count() || n === st.page) return
    start('page', { ...st, page: n, back: false }, 0.31)
  }
  function close() {
    if (st.open) start('close', { ...st, open: false }, 0.36)
  }
  function abort() {
    drop()
    job = null
    goal = speed = press = 0
    phys = target(st)
    sync()
    wake()
  }
  function resetAction() {
    if (!ready()) return
    let changed = st.printed || job || drag
    st = normalize()
    abort()
    if (changed) tell('reset')
  }
  function down(e) {
    if (
      !ready() ||
      drag ||
      !rendered ||
      e.button !== 0 ||
      e.isPrimary === false ||
      (job && job.action !== 'print')
    )
      return
    let b = e.currentTarget
    if (b.hidden) return
    e.preventDefault()
    drag = {
      b,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
      w: area.getBoundingClientRect().width,
      moved: false,
      pull: b === strip && !st.torn,
    }
    try {
      b.setPointerCapture(e.pointerId)
    } catch {}
    if (b === feed && !reduce()) press = 1
    sync()
    if (job) draw()
    else wake()
  }
  function move(e) {
    let z = drag
    if (!z || z.id !== e.pointerId) return
    e.preventDefault()
    z.dx = ((e.clientX - z.x) * 640) / max(1, z.w)
    z.dy = ((e.clientY - z.y) * 640) / max(1, z.w)
    z.moved = z.moved || abs(z.dx) > 9 || abs(z.dy) > 12
    if (!z.moved) return
    if (z.pull && !reduce()) {
      goal = Math.tanh(z.dx / 101)
      if (!raf) wake()
    }
  }
  function drop() {
    let z = drag
    drag = null
    if (z)
      try {
        if (z.b.hasPointerCapture(z.id)) z.b.releasePointerCapture(z.id)
      } catch {}
    return z
  }
  function up(e) {
    if (!drag || drag.id !== e.pointerId) return
    move(e)
    let z = drop()
    press = 0
    let x = z.dx,
      horiz = abs(x) > abs(z.dy) * 0.72
    goal = 0
    sync()
    if (!z.moved) trigger()
    else if (z.pull && horiz && abs(x) >= 66) {
      if (!reduce()) phys.a = clamp(phys.a * 0.7 + 0.3 * Math.tanh(x / 101), -1, 1)
      tear()
    } else if (z.b === strip && st.open && horiz && abs(x) > 56) {
      if (count() > 1) go(st.page + (x < 0 ? 1 : -1))
      else trigger()
    } else if (z.b === strip && st.torn && !st.open && horiz && abs(x) > 56) trigger()
    if (!raf) wake()
  }
  function cancel(e) {
    if (!drag || (e && drag.id !== e.pointerId)) return
    drop()
    press = goal = 0
    sync()
    wake()
  }
  function hover(e) {
    if (drag || reduce() || e.pointerType === 'touch' || !ready()) return
    let b = area.getBoundingClientRect(),
      v = clamp((2 * (e.clientX - b.left)) / max(1, b.width) - 1, -1, 1)
    if (abs(tilt - v) > 0.018) {
      tilt = v
      if (!raf && !clock) raf = frames.requestAnimationFrame(frame)
    }
  }
  function leaveArea() {
    if (tilt && !drag) {
      tilt = 0
      if (!raf && ready() && !clock) raf = frames.requestAnimationFrame(frame)
    }
  }
  function keysDown(e) {
    if (!ready() || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') {
      if (drag || job) abort()
      else if (detail.open) detail.open = false
      else if (st.open) close()
      else if (st.printed && !st.torn) resetAction()
      return
    }
    if (!e.target.closest('button') || e.repeat) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      if (st.open && count() > 1) go(st.page + (e.key === 'ArrowLeft' ? -1 : 1))
      else trigger()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      trigger()
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('hit')) {
      e.preventDefault()
      trigger()
    }
  }
  function visible(flag) {
    live = flag
    if (ready()) wake()
    else {
      stop()
      cancel()
    }
  }
  function checkView() {
    let r = host.getBoundingClientRect()
    visible(r.width > 0 && r.bottom > 0 && r.right > 0 && r.left < innerWidth && r.top < innerHeight)
  }
  function resize() {
    if (!io) checkView()
    else if (
      ready() &&
      area &&
      cv &&
      cv.width !== iround(area.getBoundingClientRect().width * clamp(devicePixelRatio || 1, 1, 2))
    )
      wake()
    else if (!rendered) checkView()
  }
  function docChange() {
    if (document.hidden) {
      stop()
      cancel()
    } else checkView()
  }
  function motion() {
    if (reduce()) {
      tilt = goal = 0
    }
    wake()
  }
  function update(next = {}) {
    if (dead) return
    let old = m,
      wasPlain = p.plain
    p = { ...p, ...next }
    m = story(p)
    let changed = !old || m.f.some((s, i) => s !== old.f[i]),
      rebuild = !old || !!wasPlain !== !!p.plain,
      restore = changed || 'state' in next
    if (rebuild || restore) {
      stop()
      drop()
      job = null
      goal = speed = tilt = press = 0
      if (changed) doc = null
      if (rebuild) releaseAll()
      st = normalize(restore ? next.state || {} : st)
      phys = target(st)
    }
    if (rebuild) build()
    else if (changed || 'skin' in next) text()
    if ('textures' in next) flush()
    if (changed || 'skin' in next || 'textures' in next) dirty = true
    if (reduce()) tilt = 0
    sync()
    if (!p.plain) checkView()
    else stop()
  }
  function dispose() {
    if (dead) return
    dead = true
    stop()
    drop()
    unbind()
    io?.disconnect()
    ro?.disconnect()
    window.removeEventListener('resize', resize)
    window.removeEventListener('scroll', checkView, true)
    document.removeEventListener('visibilitychange', docChange)
    media?.removeEventListener?.('change', motion)
    releaseAll()
    boxEl.replaceChildren()
    host.remove()
    if (clock) {
      clock.step = null
      clock.doc = null
      testClocks.delete(root)
    }
    p = {}
    m =
      job =
      phys =
      area =
      feed =
      strip =
      hint =
      tools =
      primary =
      prev =
      next =
      pg =
      first =
      fold =
      reset =
      detail =
      copy =
        null
  }
  if (clock) clock.step = (dt) => frame(performance.now(), dt)
  window.addEventListener('resize', resize)
  document.addEventListener('visibilitychange', docChange)
  media?.addEventListener?.('change', motion)
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((a) => {
      let x = a.at(-1)
      visible(x.isIntersecting && x.intersectionRatio > 0)
    })
    io.observe(host)
  } else window.addEventListener('scroll', checkView, true)
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(resize)
    ro.observe(host)
  }
  update(initialProps)
  return { update, dispose }
}
