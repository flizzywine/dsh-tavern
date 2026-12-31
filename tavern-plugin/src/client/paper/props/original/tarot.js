// universal-tarot-card.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

const PI = Math.PI,
  T = 2 * PI,
  W = 640,
  H = 1056,
  sat = (x) => Math.max(0, Math.min(1, x)),
  lim = (x) => Math.max(-1, Math.min(1, x)),
  tiles = new Map()
const serif = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",Georgia,serif'
function hash(s) {
  let n = 2166136261
  for (const c of String(s)) n = Math.imul(n ^ c.codePointAt(0), 16777619)
  return n >>> 0
}
function rng(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
function sheet(w, h) {
  const el = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  el.width = w
  el.height = h
  return el
}
function ctx(el) {
  let c = el.getContext('2d')
  if (!c) throw Error('无法创建 Canvas 2D')
  return c
}
function drop(el) {
  if (el?.close) return el.close()
  if (el) {
    el.width = 0
    el.height = 0
  }
}
function path(c, ps, color, width = 1, fill = false, close = false) {
  c.beginPath()
  ps.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
  if (close) c.closePath()
  if (fill) {
    c.fillStyle = color
    c.fill()
  } else {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
}
function oval(c, x, y, r, h, col, w = 1, fill = false, rot = 0) {
  c.beginPath()
  c.ellipse(x, y, r, h, rot, 0, T)
  if (fill) {
    c.fillStyle = col
    c.fill()
  } else {
    c.strokeStyle = col
    c.lineWidth = w
    c.stroke()
  }
}
function dot(c, x, y, r, col) {
  oval(c, x, y, r, r, col, 1, true)
}
function rect(c, x, y, w, h, r) {
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
function frame(c, x, y, w, h, r, col, k) {
  rect(c, x, y, w, h, r)
  c.strokeStyle = col
  c.lineWidth = k
  c.stroke()
}
function stops(g, s) {
  s.forEach(([a, v]) => g.addColorStop(a, v))
  return g
}
function star(c, x, y, r, n, col, ratio = 0.32, angle = -PI / 2) {
  let ps = []
  for (let i = 0; i < n * 2; i++) {
    let t = angle + (i * PI) / n,
      d = i % 2 ? r * ratio : r
    ps.push([x + Math.cos(t) * d, y + Math.sin(t) * d])
  }
  path(c, ps, col, 1, true, true)
}
function lace(c, x, y, r, n, m, w) {
  for (let j = 0; j < m; j++) {
    let p = []
    for (let i = 0; i <= 600; i++) {
      let t = (T * i) / 600,
        d = r * (1 + 0.096 * Math.cos(n * t + (T * j) / m) + 0.036 * Math.cos(4 * t))
      p.push([x + d * Math.cos(t), y + d * Math.sin(t)])
    }
    path(c, p, '#fff', w)
  }
}
function rays(c, x, y, r, l, n) {
  for (let j = 0; j < n; j++) {
    let t = (j * T) / n,
      d = l * (j % 4 === 0 ? 1 : j % 2 === 0 ? 0.74 : 0.5),
      a = Math.cos(t),
      b = Math.sin(t)
    path(
      c,
      [
        [x + r * a, y + r * b],
        [x + (r + d) * a, y + (r + d) * b],
      ],
      '#fff',
      j % 4 === 0 ? 2 : 1,
    )
  }
}
/* 一、字段层：只识别结构和方向，正文绝不参与随机判定 */
function parse(s) {
  let a = String(s)
      .trim()
      .replace(/^[【\[]|[】\]]$/g, '')
      .split(/[｜|]/)
      .map((t) => t.trim()),
    trigger = a.shift(),
    skin = { labels: {} },
    map = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副标题: 'subtitle' }
  while (a.length) {
    let m = /^(风格|徽章|抬头|印章|封条|副标题)\s*[=＝]\s*([\s\S]*)$/.exec(a[a.length - 1])
    if (!m) break
    a.pop()
    if (map[m[1]]) skin.labels[map[m[1]]] = m[2]
    else skin[m[1] === '风格' ? 'preset' : 'emblem'] = m[2]
  }
  return { trigger, fields: [a[0] || '', a[1] || '', a[2] || '', a.slice(3).join('｜')], skin }
}
function fields(a) {
  return [0, 1, 2, 3].map((i) => String(a?.[i] ?? '').trim())
}
function wrap(c, s, width) {
  let out = []
  if (!s) return out
  for (let para of s.split(/\r?\n/)) {
    let row = ''
    for (let part of para.match(/[a-zA-Z0-9'’_-]+|./gu) || []) {
      if (!row && !part.trim()) continue
      if (c.measureText(row + part).width > width && row) {
        out.push(row.trimEnd())
        row = ''
      }
      if (c.measureText(part).width > width) {
        for (let ch of part) {
          if (row && c.measureText(row + ch).width > width) {
            out.push(row)
            row = ''
          }
          row += ch
        }
      } else row += part
    }
    out.push(row.trimEnd())
  }
  return out
}
function type(c, s, x, y, width, size, min, lines, col, weight = 500) {
  if (!s) return
  let a
  s = String(s)
  c.save()
  do {
    c.font = weight + ' ' + size + 'px ' + serif
    a = wrap(c, s, width)
    if (a.length <= lines || size <= min) break
    size -= 2
  } while (size > 0)
  if (a.length > lines) {
    a.length = lines
    let b = Array.from(a[lines - 1])
    while (b.length && c.measureText(b.join('') + '…').width > width) b.pop()
    a[lines - 1] = b.join('') + '…'
  }
  c.fillStyle = col
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  a.forEach((t, i) => c.fillText(t, x, y + (i - (a.length - 1) / 2) * size * 1.16, width))
  c.restore()
}
/* 二、SurfaceSkin：纸、金属、版画油墨、压纹、侧边分开 */
const skins = {
  cotton: {
    name: '古典烫金棉纸',
    back: '#143938',
    face: '#f2e4c4',
    ink: '#153f40',
    sky: '#123c41',
    wash: '#c8c1a1',
    foil: ['#844817', '#c18c3c', '#f6d790', '#fff9da'],
    edge: ['#75502d', '#e4c692', '#fff2cf', '#b38849'],
    grain: 0.35,
    relief: 1.5,
  },
  night: {
    name: '黑夜暗金',
    back: '#191923',
    face: '#20202a',
    ink: '#edcd93',
    sky: '#10121c',
    wash: '#64524a',
    foil: ['#613921', '#906734', '#cba564', '#ffdfa0'],
    edge: ['#14131a', '#4e423b', '#987343', '#201e29'],
    grain: 0.28,
    relief: 2.8,
  },
  silver: {
    name: '冷银星图',
    back: '#203451',
    face: '#dae4e9',
    ink: '#192f4a',
    sky: '#122541',
    wash: '#7194aa',
    foil: ['#536779', '#94a9c3', '#e3f5ff', '#ffffff'],
    edge: ['#465d79', '#bdc9d8', '#f6ffff', '#95aebc'],
    grain: 0.23,
    relief: 1.1,
  },
  ink: {
    name: '东方宣纸水墨',
    back: '#e2d7bf',
    face: '#f4ecd6',
    ink: '#273b34',
    sky: '#d5d3ba',
    wash: '#789080',
    foil: ['#643527', '#985029', '#c28d49', '#fff0b2'],
    edge: ['#83684b', '#dac29a', '#f8eacc', '#aea185'],
    grain: 0.49,
    relief: 0.8,
  },
  holo: {
    name: '现代全息覆膜',
    back: '#342557',
    face: '#eeeaf6',
    ink: '#332757',
    sky: '#221d43',
    wash: '#9a8ebd',
    foil: ['#7654a7', '#f2a7df', '#82ecee', '#fffde7'],
    edge: ['#463160', '#6ccbd5', '#fee4ff', '#ae83d3'],
    grain: 0.2,
    relief: 1.9,
  },
}
const emblems = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
function skinOf(input = {}) {
  let raw = String(input.preset || '').toLowerCase(),
    id = Object.hasOwnProperty.call(skins, raw)
      ? raw
      : /全息|虹|幻|镭|holo|膜/.test(raw)
        ? 'holo'
        : /宣|东方|墨|水彩|ink/.test(raw)
          ? 'ink'
          : /冷|银|星图|silver|冰/.test(raw)
            ? 'silver'
            : /夜|暗|黑|night|dark/.test(raw)
              ? 'night'
              : 'cotton'
  let emblem = emblems.includes(input.emblem) ? input.emblem : 'compass'
  return {
    ...skins[id],
    id,
    emblem,
    labels: { header: 'ARCANA', stamp: '✦', seal: '✧', subtitle: 'FOLIO', ...input.labels },
  }
}
/* 每种纸只生成一次无缝微纹理。缓存不包含用户图像或文本。 */
function grain(s) {
  if (tiles.has(s.id)) return tiles.get(s.id)
  const n = 384,
    el = sheet(n, n),
    c = ctx(el),
    rand = rng(hash(s.id)),
    d = c.createImageData(n, n)
  for (let i = 0; i < n * n; i++) {
    let x = i % n,
      y = Math.floor(i / n),
      v = (rand() + rand() - 1) * 96
    if (s.id === 'night') v += Math.cos(((x + y) * PI) / 4) * Math.cos(((x - y) * PI) / 4) * 52
    if (s.id === 'silver') v += Math.sin((y * PI) / 2) * 48 + rand() * 14
    if (s.id === 'ink') v += 19 * Math.cos((T * x) / 96) * Math.sin((T * y) / 64)
    if (s.id === 'holo') v += Math.cos(((x * 2 + y) * PI) / 3) * 61
    d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v > 0 ? 255 : 0
    d.data[i * 4 + 3] = Math.abs(v)
  }
  c.putImageData(d, 0, 0)
  for (let i = 0; i < (s.id === 'ink' ? 1400 : 780); i++) {
    let x = rand() * n,
      y = rand() * n,
      len = rand() * { ink: 70, cotton: 26, night: 9, silver: 42, holo: 13 }[s.id],
      a =
        s.id === 'holo'
          ? 0.48
          : s.id === 'silver'
            ? 0
            : s.id === 'night'
              ? (PI / 4) * (i % 2 ? 1 : -1)
              : rand() * T,
      dx = len * Math.cos(a),
      dy = len * Math.sin(a),
      bend = rand() * 3 - 1.5
    c.strokeStyle = i % 3 ? 'rgba(255,255,255,.31)' : 'rgba(40,15,9,.32)'
    c.lineWidth = rand() * 1.4 + 0.3
    for (let u of [x, x + (x < n / 2 ? n : -n)])
      for (let v of [y, y + (y < n / 2 ? n : -n)]) {
        c.beginPath()
        c.moveTo(u, v)
        c.quadraticCurveTo(u + dx * 0.45 + bend, v + dy * 0.5 + bend, u + dx, v + dy)
        c.stroke()
      }
  }
  tiles.set(s.id, el)
  return el
}
function texture(c, s, amount) {
  c.save()
  c.globalAlpha = amount
  c.fillStyle = c.createPattern(grain(s), 'repeat')
  c.fillRect(0, 0, W, H)
  c.restore()
}
function photo(c, image, x, y, w, h, cover = true) {
  let a = image.naturalWidth || image.width,
    b = image.naturalHeight || image.height
  if (!a || !b) throw Error('无效图像尺寸')
  let k = (cover ? Math.max : Math.min)(w / a, h / b)
  c.save()
  try {
    c.beginPath()
    c.rect(x, y, w, h)
    c.clip()
    c.drawImage(image, x + (w - a * k) / 2, y + (h - b * k) / 2, a * k, b * k)
  } finally {
    c.restore()
  }
}
async function decode(v) {
  if (typeof v === 'string') {
    if (!isLocalImageUrl(v)) throw Error('仅限本地图像')
    let img = new Image()
    img.src = v
    v = img
  }
  if (!v) throw Error('图像不存在')
  if (typeof v.decode === 'function' && (!v.complete || !v.naturalWidth)) await v.decode()
  if (!(v.naturalWidth || v.width) || !(v.naturalHeight || v.height)) throw Error('解码失败')
  let a = sheet(2, 2)
  try {
    let c = ctx(a)
    c.drawImage(v, 0, 0, 2, 2)
    c.getImageData(0, 0, 1, 1)
  } finally {
    drop(a)
  }
  return v
}
/* 九种纹章。徽章位图同时提取明暗掩模，在原图上局部烫印 */
function emblem(c, m, s, x, y, r, img) {
  c.save()
  m.save()
  c.translate(x, y)
  m.translate(x, y)
  c.scale(r / 100, r / 100)
  m.scale(r / 100, r / 100)
  const white = '#fff'
  if (img) {
    let a = sheet(256, 256),
      d = ctx(a)
    photo(d, img, 0, 0, 256, 256, false)
    c.drawImage(a, -90, -90, 180, 180)
    let p = d.getImageData(0, 0, 256, 256)
    for (let i = 0; i < p.data.length; i += 4) {
      p.data[i + 3] *= 0.18 + 0.62 * (1 - (p.data[i] * 0.3 + p.data[i + 1] * 0.59 + p.data[i + 2] * 0.11) / 255)
      p.data[i] = p.data[i + 1] = p.data[i + 2] = 255
    }
    d.putImageData(p, 0, 0)
    m.drawImage(a, -90, -90, 180, 180)
    drop(a)
  } else {
    m.lineJoin = 'round'
    m.lineCap = 'round'
    function stroke(points, w = 5) {
      path(m, points, white, w)
    }
    function curve(d, w = 5, fill = false) {
      let p = new Path2D(d)
      m.strokeStyle = m.fillStyle = white
      m.lineWidth = w
      if (fill) m.fill(p)
      else m.stroke(p)
    }
    switch (s.emblem) {
      case 'star':
        star(m, 0, 0, 94, 8, white, 0.34)
        star(m, 0, 0, 100, 4, white, 0.15)
        break
      case 'compass':
        for (let j = 0; j < 8; j++) {
          let a = j % 2 ? 64 : 96
          path(
            m,
            [
              [0, -a],
              [0, 0],
              [16, -16],
            ],
            white,
            1,
            true,
          )
          stroke(
            [
              [0, -a],
              [-16, -16],
              [0, 0],
            ],
            2,
          )
          m.rotate(PI / 4)
        }
        oval(m, 0, 0, 53, 53, white, 2)
        break
      case 'anchor':
        oval(m, 0, -68, 16, 16, white, 8)
        stroke(
          [
            [0, -52],
            [0, 79],
          ],
          10,
        )
        stroke(
          [
            [-41, -32],
            [41, -32],
          ],
          8,
        )
        curve('M -72 10 Q -69 52 0 80 Q 69 52 72 10', 9)
        for (let i of [-1, 1])
          path(
            m,
            [
              [i * 55, 19],
              [i * 76, -10],
              [i * 88, 26],
            ],
            white,
            1,
            true,
          )
        break
      case 'wing':
        for (let i = 0; i < 6; i++) {
          let a = -76 + i * 22
          curve(
            `M -62 ${57 - i * 11} Q -72 ${a + 15} 8 ${a + 14} Q 61 ${a + 20} ${88 - i * 12} ${a} Q 55 ${a + 36} 0 ${a + 30}`,
            3,
          )
        }
        curve('M -75 83 Q -47 22 25 -33', 7)
        break
      case 'crown':
        stroke(
          [
            [-65, 36],
            [-86, -50],
            [-38, -8],
            [0, -70],
            [38, -8],
            [86, -50],
            [65, 36],
            [-65, 36],
          ],
          7,
        )
        stroke(
          [
            [-61, 55],
            [61, 55],
          ],
          9,
        )
        for (let j of [-1, 0, 1]) {
          dot(m, 86 * j, j ? -56 : -77, 9, white)
          star(m, j * 38, 13, 13, 4, white)
        }
        break
      case 'seal':
        lace(m, 0, 0, 72, 12, 6, 2)
        oval(m, 0, 0, 54, 54, white, 4)
        for (let i = 0; i < 6; i++) {
          oval(m, 0, -23, 10, 22, white, 4)
          m.rotate(PI / 3)
        }
        break
      case 'gear':
        for (let j = 0; j < 12; j++) {
          m.fillStyle = white
          m.fillRect(-10, -89, 20, 27)
          m.rotate(T / 12)
        }
        oval(m, 0, 0, 60, 60, white, 19)
        oval(m, 0, 0, 29, 29, white, 9)
        for (let j = 0; j < 6; j++) {
          stroke(
            [
              [0, 32],
              [0, 51],
            ],
            8,
          )
          m.rotate(T / 6)
        }
        break
      case 'crest':
        curve('M0 -83 Q28 -60 71 -61 L65 16 Q56 57 0 88 Q-56 57 -65 16 L-71 -61 Q-28 -60 0 -83Z', 7)
        curve('M0 -66L0 70 M-54 -18 L54 -18', 4)
        star(m, 29, 7, 20, 4, white)
        star(m, -29, -38, 16, 4, white)
        break
      case 'none':
        break
    }
  }
  c.restore()
  m.restore()
}
function leaf(c, x, y, angle, r, col) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(-r * 0.34, -r * 0.48, 0, -r)
  c.quadraticCurveTo(r * 0.28, -r * 0.34, 0, 0)
  c.strokeStyle = col
  c.lineWidth = 1.45
  c.stroke()
  path(
    c,
    [
      [0, 0],
      [0, -r * 0.8],
    ],
    col,
    1,
  )
  c.restore()
}
function trim(c, m, s) {
  let white = '#fff'
  frame(m, 19, 19, 602, 1018, 23, white, 4)
  frame(m, 28, 28, 584, 1000, 16, white, 1.6)
  frame(m, 39, 39, 562, 978, 13, white, 1.7)
  for (let j = 0; j < 2; j++) {
    m.save()
    if (j) {
      m.translate(W, H)
      m.rotate(PI)
    }
    for (let i = 0; i < 54; i++) {
      let x = 55 + i * 10
      dot(m, x, 33.5, i % 5 === 0 ? 2 : 1, white)
    }
    for (let i = 0; i < 96; i++) {
      let y = 53 + i * 10
      dot(m, 33.5, y, i % 4 ? 1 : 2, white)
    }
    for (let k = 0; k < 2; k++) {
      m.save()
      if (k) {
        m.translate(W, 0)
        m.scale(-1, 1)
      }
      for (let n = 0; n < 7; n++)
        path(
          m,
          [
            [45, 114 - n * 9],
            [45 + n * 9, 45],
          ],
          white,
          1.3,
        )
      star(m, 69, 71, 17, 4, white, 0.29)
      m.restore()
    }
    m.restore()
  }
  if (s.id === 'night') {
    for (let i = 0; i < 3; i++) frame(m, 46 + i * 5, 46 + i * 5, 548 - i * 10, 964 - i * 10, 5, white, 1)
  }
  if (s.id === 'ink') {
    for (let j = 0; j < 2; j++) {
      c.save()
      if (j) {
        c.translate(W, H)
        c.rotate(PI)
      }
      c.fillStyle = '#a53d2c'
      c.fillRect(51, 100, 29, 39)
      frame(c, 54, 103, 23, 33, 2, '#f2d6ac', 2)
      star(c, 65.5, 119, 8, 4, '#f7d5b7')
      c.restore()
    }
  }
}
/* 对称背版：精密玫瑰线、两端花窗及旋转对称的棕榈叶 */
function back(c, m, s, img) {
  const white = '#fff',
    light = s.id === 'ink' ? '#5d543b' : '#f8deac'
  if (img.body) {
    photo(c, img.body, 0, 0, W, H)
    c.fillStyle = s.back + '47'
    c.fillRect(0, 0, W, H)
  }
  c.save()
  c.globalAlpha = img.body ? 0.08 : 0.133
  for (let i = -22; i < 26; i++)
    for (let j of [-1, 1])
      path(
        c,
        [
          [320 + i * 43, 0],
          [320 + i * 43 + j * 528, H],
        ],
        light,
        1.4,
      )
  for (let y = 12; y < H; y += 43)
    for (let x = 19; x < W; x += 43) star(c, x + (y % 86 > 42 ? 21 : 0), y, 4, 4, light)
  c.restore()
  m.save()
  m.globalAlpha = img.body ? 0.65 : 1
  for (let j = 0; j < 2; j++) {
    m.save()
    if (j) {
      m.translate(W, H)
      m.rotate(PI)
    }
    for (let k of [-1, 1]) {
      m.save()
      m.translate(320, 0)
      m.scale(k, 1)
      for (let i = 0; i < 8; i++) {
        m.beginPath()
        m.moveTo(0, 105 + i * 3)
        m.bezierCurveTo(115, 98 + i * 5, 253 - i * 6, 210, 254 - i * 4, 519)
        m.strokeStyle = white
        m.lineWidth = i === 0 ? 3 : 1.05
        m.stroke()
      }
      for (let i = 0; i < 12; i++) {
        let t = i / 11,
          x = 109 + 135 * Math.sin(t * 1.4),
          y = 120 + 274 * t
        leaf(m, x, y, 1.4 + t * 0.57, 26 + 12 * Math.sin(PI * t), white)
        dot(m, x - 3, y, 2.3, white)
      }
      for (let i = 0; i < 6; i++) {
        m.beginPath()
        m.arc(0, 528, 248 + i * 3.6, PI * 1.5, PI * 2)
        m.strokeStyle = white
        m.lineWidth = i === 4 ? 2 : 1
        m.stroke()
      }
      for (let i = 0; i < 4; i++) star(m, 230 - i * 26, 108 + i * 8, 9 - i, 4, white)
      m.restore()
    }
    lace(m, 320, 226, 87, 10, 8, 1)
    rays(m, 320, 226, 42, 29, 60)
    oval(m, 320, 226, 40, 40, white, 2.8)
    type(m, s.labels.seal, 320, 226, 62, 38, 14, 2, white)
    type(m, s.labels.header, 320, 84, 340, 25, 13, 2, white, 600)
    type(m, s.labels.subtitle, 320, 353, 225, 17, 12, 2, white)
    m.restore()
  }
  m.restore()
  dot(c, 320, 528, 236, s.back + (img.body ? '6a' : 'ea'))
  lace(m, 320, 528, 195, 16, 13, 1.12)
  rays(m, 320, 528, 104, 64, 128)
  for (let r of [93, 99, 174, 178, 229, 236]) oval(m, 320, 528, r, r, white, r === 99 || r === 236 ? 3 : 1.7)
  for (let j = 0; j < 16; j++) {
    let t = (j * T) / 16
    star(m, 320 + 194 * Math.cos(t), 528 + 194 * Math.sin(t), j % 4 === 0 ? 15 : 8, 4, white, 0.35, t)
  }
  emblem(c, m, s, 320, 528, 84, img.emblem)
}
/* 铜版画：种子控制天体、线刻丘陵、海面反照和植物；文字不作关键词映射 */
function arch(c) {
  c.beginPath()
  c.moveTo(68, 780)
  c.lineTo(68, 363)
  c.bezierCurveTo(68, 233, 163, 126, 320, 126)
  c.bezierCurveTo(477, 126, 572, 233, 572, 363)
  c.lineTo(572, 780)
  c.closePath()
}
function engraving(c, m, s, seed) {
  let random = rng(seed),
    east = s.id === 'ink',
    col = east ? '#35443b' : '#e4d9af',
    sky = s.sky,
    white = '#fff',
    y0 = 378
  let grad = stops(c.createLinearGradient(0, 126, 0, 780), [
    [0, sky],
    [0.49, s.wash],
    [0.8, sky],
    [1, sky],
  ])
  c.fillStyle = grad
  c.fillRect(60, 120, 520, 670)
  for (let i = 0; i < 144; i++) {
    let y = 135 + i * 3.25
    c.globalAlpha = 0.24 + 0.15 * Math.cos(i * 0.059)
    path(
      c,
      [
        [60, y],
        [580, y],
      ],
      sky,
      1.1,
    )
  }
  c.globalAlpha = 1
  for (let i = 0; i < 130; i++) {
    let x = 68 + random() * 504,
      y = 146 + random() * 379
    if (i % 9 === 0) star(m, x, y, 4 + random() * 8, 4, white, 0.21)
    else dot(c, x, y, 0.65 + random() * 1.5, col)
  }
  for (let j = 0; j < 4; j++) {
    c.globalAlpha = 0.66
    oval(c, 320, y0, 165 + j * 23, 146 + j * 21, col, 1.3, false, j * 0.5)
  }
  c.globalAlpha = 1
  if (s.id === 'silver' || s.id === 'holo') {
    for (let j = 0; j < 6; j++) {
      let ps = []
      for (let i = 0; i < 5; i++) {
        let x = 95 + 450 * random(),
          y = 195 + random() * 280
        ps.push([x, y])
        dot(m, x, y, 3, white)
      }
      m.globalAlpha = 0.6
      path(m, ps, white, 1)
      m.globalAlpha = 1
    }
  }
  rays(m, 320, y0, 117, 102, 144)
  oval(m, 320, y0, 109, 109, white, 2)
  oval(m, 320, y0, 115, 115, white, 1.5)
  dot(c, 320, y0, 104, east ? '#aa4935' : sky)
  c.save()
  c.beginPath()
  c.arc(320, y0, 103, 0, T)
  c.clip()
  for (let j = 0; j < 98; j++) {
    let y = y0 - 103 + j * 2.2
    path(
      c,
      [
        [210, y + 15],
        [425, y - 26],
      ],
      east ? '#edb78e' : '#d0b392',
      0.7,
    )
  }
  c.restore()
  let kind = s.emblem === 'star' ? 0 : s.emblem === 'seal' ? 1 : east ? 2 : seed % 3
  if (kind === 0) {
    star(m, 320, y0, 98, 8, white, 0.21)
    star(m, 320, y0, 70, 8, white, 0.24, -PI / 8)
    for (let i of [-1, 1]) for (let j of [-1, 1]) star(m, 320 + i * 61, y0 + j * 33, 11, 4, white)
  } else if (kind === 1) {
    m.beginPath()
    m.arc(320, y0, 95, -PI * 0.37, PI * 0.62)
    m.bezierCurveTo(388, y0 + 63, 392, y0 - 42, 320 + 95 * Math.cos(-PI * 0.37), y0 + 95 * Math.sin(-PI * 0.37))
    m.closePath()
    m.fillStyle = white
    m.fill()
    star(m, 282, y0 - 25, 31, 4, white)
    star(m, 310, y0 + 12, 10, 4, white)
  } else {
    for (let j = 0; j < 9; j++) {
      let x = 250 + random() * 135,
        y = 321 + random() * 106
      path(
        m,
        [
          [x - 17, y - 5],
          [x, y],
          [x + 17, y - 10],
          [x + 4, y - 1],
          [x, y + 4],
        ],
        white,
        1,
        true,
        true,
      )
    }
    oval(m, 320, y0, 96, 96, white, 2)
  }
  /* 远近三重山脊，每层以同一地形裁切交叉排线 */
  let phases = Array.from({ length: 12 }, () => random() * T)
  for (let layer = 0; layer < 3; layer++) {
    let pts = []
    for (let x = 47; x <= 595; x += 3) {
      let y =
        549 +
        layer * 42 -
        Math.abs(x - 320) * (0.32 - layer * 0.06) +
        Math.sin(x * 0.034 + phases[layer]) * 22 +
        Math.sin(x * 0.091 + phases[3 + layer]) * 7 +
        Math.sin(x * 0.42 + phases[layer + 6]) * 3 +
        random() * 5
      pts.push([x, y])
    }
    let poly = pts.concat([
      [600, 789],
      [44, 789],
    ])
    path(c, poly, [s.wash, sky, east ? '#3e5046' : '#0b202b'][layer], 1, true, true)
    path(c, pts, col, 2.2)
    c.save()
    c.clip()
    c.globalAlpha = 0.48
    for (let j = 0; j < 70; j++) {
      let v = j * 3.1
      path(
        c,
        pts.map(([x, y]) => [x + Math.sin(x * 0.022) * v * 0.24, y + v + 2]),
        layer === 0 ? sky : east ? '#bac6ad' : s.wash,
        1.05,
      )
    }
    for (let j = -30; j < 170; j++)
      path(
        c,
        [
          [j * 5, 401],
          [j * 5 + 110, 711],
        ],
        layer === 0 ? sky : col,
        0.68,
      )
    c.restore()
  }
  let water = east ? '#c6c4a9' : sky
  c.fillStyle = water
  c.fillRect(60, 633, 520, 160)
  for (let i = 0; i < 104; i++) {
    let y = 633 + random() * 150,
      x = 50 + random() * 500
    c.globalAlpha = 0.38 + random() * 0.45
    path(
      c,
      [
        [x, y],
        [x + 15 + random() * 64, y],
      ],
      col,
      random() * 1.6 + 0.5,
    )
  }
  c.globalAlpha = 1
  for (let j = 0; j < 36; j++) {
    let a = 5 + random() * (18 + j * 1.19),
      x = 320 + random() * 40 - 20
    path(
      m,
      [
        [x - a, 637 + j * 3.8],
        [x + a, 637 + j * 3.8],
      ],
      white,
      1 + random() * 2,
    )
  }
  for (let k of [-1, 1]) {
    c.save()
    c.translate(320, 0)
    c.scale(k, 1)
    for (let n = 0; n < 3; n++) {
      let x = 180 + random() * 51,
        y = 620 + random() * 88
      c.strokeStyle = east ? '#2e4137' : col
      c.lineWidth = 2.4
      c.beginPath()
      c.moveTo(116, 795)
      c.quadraticCurveTo(x - 10, 729, x, y - 27)
      c.stroke()
      for (let j = 0; j < 8; j++) {
        let t = j / 8
        leaf(
          c,
          116 + (x - 116) * (2 * t - t * t),
          789 + (y - 789) * t,
          j % 2 ? -0.66 : 1.25,
          24 + 12 * random(),
          east ? '#304436' : col,
        )
      }
    }
    c.restore()
  }
}
// 只在正面印版首次合成时提取金色油墨和明暗交界。沿用牌背的压印与箔光管线，
// 拖动时只移动反射带，避免逐帧读像素。整张原牌等比放入边框，逆位时箔层同步旋转。
function printedFace(c, m, image, direction) {
  const w = image.naturalWidth, h = image.naturalHeight
  const foil = sheet(w, h)
  try {
    const g = foil.getContext('2d', { willReadFrequently: true })
    g.drawImage(image, 0, 0)
    const pixels = g.getImageData(0, 0, w, h)
    const a = pixels.data
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const gold = sat((Math.min(a[i], a[i + 1]) - a[i + 2] - 35) / 105)
        const edge = x && y ? Math.max(Math.abs(a[i + 1] - a[i - 3]), Math.abs(a[i + 1] - a[i - w * 4 + 1])) : 0
        a[i + 3] = Math.round((65 * gold + 0.38 * edge) * sat(a[i + 1] / 130))
      }
    }
    g.putImageData(pixels, 0, 0)
    for (const layer of [c, m]) {
      layer.save()
      if (/逆|revers|invert/i.test(direction)) {
        layer.translate(W, H)
        layer.rotate(PI)
      }
      photo(layer, layer === c ? image : foil, 48, 48, W - 96, H - 96, false)
      layer.restore()
    }
  } finally {
    drop(foil)
  }
}
function front(c, m, s, f, img) {
  let [name, dir, keys] = f,
    inv = /逆|revers|invert/i.test(dir),
    white = '#fff'
  c.save()
  m.save()
  arch(c)
  c.clip()
  arch(m)
  m.clip()
  if (inv) {
    for (let a of [c, m]) {
      a.translate(640, 906)
      a.rotate(PI)
    }
  }
  engraving(c, m, s, hash(name + '|' + s.emblem))
  c.restore()
  m.restore()
  arch(m)
  m.lineWidth = 5
  m.strokeStyle = white
  m.stroke()
  m.save()
  m.translate(320, 450)
  m.scale(1.033, 1.028)
  m.translate(-320, -450)
  arch(m)
  m.lineWidth = 1.7
  m.stroke()
  m.restore()
  for (let i of [-1, 1]) {
    star(m, 320 + i * 187, 152, 30, 4, white, 0.28)
    star(m, 320 + i * 213, 125, 10, 4, white)
    path(
      m,
      [
        [320 + i * 65, 811],
        [320 + i * 238, 811],
      ],
      white,
      2,
    )
    star(m, 320 + i * 238, 811, 6, 4, white)
  }
  if (img.emblem || s.emblem !== 'none') {
    dot(c, 320, 783, 46, s.sky)
    oval(m, 320, 783, 46, 46, white, 3.5)
    oval(m, 320, 783, 40, 40, white, 1)
    emblem(c, m, s, 320, 783, 33, img.emblem)
  }
  type(m, s.labels.header, 320, 84, 345, 25, 13, 2, white, 600)
  type(c, name, 320, keys ? 881 : 906, 483, 55, 24, 2, s.ink, 600)
  type(c, keys, 320, name ? 945 : 911, 488, 25, 17, 2, s.ink)
  type(m, s.labels.stamp, 138, 989, 122, 19, 12, 1, white)
  type(c, dir, 320, 989, 207, 22, 14, 1, s.ink, 600)
  type(m, s.labels.subtitle, 489, 989, 150, 16, 12, 1, white)
}
/* 离屏印版：底材、蚀刻油墨、压痕与箔膜遮罩各自独立。 */
function plate(s, f, img, face, q) {
  let w = Math.round(W * q),
    h = Math.round(H * q),
    base = sheet(w, h),
    mask = sheet(w, h),
    c = ctx(base),
    m = ctx(mask)
  try {
    for (let a of [c, m]) {
      a.scale(w / W, h / H)
      rect(a, 0, 0, W, H, 34)
      a.clip()
      a.lineJoin = 'round'
    }
    c.fillStyle = face ? s.face : s.back
    c.fillRect(0, 0, W, H)
    if (face && img.face) printedFace(c, m, img.face, f[1])
    else if (face) front(c, m, s, f, img)
    else back(c, m, s, img)
    trim(c, m, s)
    texture(c, s, s.grain)
    let shade = stops(c.createLinearGradient(0, 0, W, H), [
      [0, '#fff2'],
      [0.27, '#fff0'],
      [0.64, '#24190508'],
      [1, '#150e183b'],
    ])
    c.fillStyle = shade
    c.fillRect(0, 0, W, H)
    let rand = rng(hash(s.id))
    for (let i = 0; i < 480; i++) {
      let x = rand() * W,
        y = rand() * H
      if (i % 2) x = i % 4 === 1 ? rand() * 18 : W - rand() * 18
      else y = i % 4 ? rand() * 18 : H - rand() * 18
      dot(c, x, y, rand() * 1.65, i % 3 ? '#fff5' : '#4725074a')
    }
    frame(c, 3, 3, W - 6, H - 6, 32, '#fff8', 4)
    frame(c, 8, 8, W - 16, H - 16, 28, '#28152150', 3)
    m.globalCompositeOperation = 'destination-out'
    m.globalAlpha = 0.36
    m.fillStyle = m.createPattern(grain(s), 'repeat')
    m.fillRect(0, 0, W, H)
    m.globalCompositeOperation = 'source-over'
    m.globalAlpha = 1
    c.globalAlpha = 0.52
    c.drawImage(mask, -s.relief, -s.relief, W, H)
    c.globalAlpha = 0.64
    c.globalCompositeOperation = 'multiply'
    m.globalCompositeOperation = 'source-in'
    m.fillStyle = '#271507'
    m.fillRect(0, 0, W, H)
    c.drawImage(mask, s.relief, s.relief, W, H)
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
    m.fillStyle = '#fff'
    m.fillRect(0, 0, W, H)
    m.globalCompositeOperation = 'source-over'
    return { base, mask }
  } catch (e) {
    drop(base)
    drop(mask)
    throw e
  }
}
export function preparePlates({ fields: input, skin, state, plateScale }) {
  const q = plateScale || 1
  const s = skinOf(skin)
  const f = fields(input)
  const back = plate(s, f, {}, false, q)
  if (state?.open) {
    const front = plate(s, f, {}, true, q)
    return { back: back.base, backMask: back.mask, front: front.base, frontMask: front.mask }
  }
  return { back: back.base, backMask: back.mask }
}
// 全局复用单个金属箔合成草稿板，避免每张塔罗牌常驻一张冗余整版。
let sharedMetal = null
function metalBuffer(w, h) {
  if (!sharedMetal) sharedMetal = sheet(w, h)
  else if (sharedMetal.width !== w || sharedMetal.height !== h) {
    sharedMetal.width = w
    sharedMetal.height = h
  }
  return sharedMetal
}
function build(s, f, img, q, prepared) {
  let backPlate = prepared?.back ? { base: prepared.back, mask: prepared.backMask } : plate(s, f, img, false, q),
    frontPlate = prepared?.front ? { base: prepared.front, mask: prepared.frontMask } : null
  let a = backPlate.base
  return {
    s,
    back: backPlate,
    front: frontPlate,
    mix: null,
    rest: sheet(a.width, a.height),
    ensureFront() {
      if (!this.front) this.front = plate(s, f, img, true, q)
      return this.front
    },
    ensureMix() {
      if (!this.mix) this.mix = sheet(a.width, a.height)
      return this.mix
    },
    destroy() {
      for (let el of [
        this.back?.base,
        this.back?.mask,
        this.front?.base,
        this.front?.mask,
        this.mix,
        this.rest,
      ])
        drop(el)
    },
  }
}
/* 入射角驱动反光，不用时间相位。箔层有独立的反射谱，透明覆膜另有窄高光。 */
function light(pack, plate, A, B, p, target) {
  let s = pack.s,
    [lo, mid, hi, hot] = s.foil,
    w = target.width,
    h = target.height,
    metal = metalBuffer(w, h),
    c = ctx(metal),
    d = ctx(target)
  let tilt = A * 0.64 + B * 0.31 + Math.sin(p * PI) * 0.69,
    band = 0.4 + tilt * 0.71
  let x = w * band,
    y = h * (0.39 + B * 0.22),
    dx = w * (0.78 - 0.16 * B),
    dy = h * (0.28 + 0.18 * A)
  c.clearRect(0, 0, w, h)
  c.drawImage(plate.mask, 0, 0)
  c.globalCompositeOperation = 'source-in'
  let g = c.createLinearGradient(x - dx, y - dy, x + dx, y + dy)
  if (s.id === 'holo')
    stops(g, [
      [0, lo],
      [0.16, '#83cbf3'],
      [0.32, mid],
      [0.41, '#ffe99a'],
      [0.46, '#95ffdf'],
      [0.51, hot],
      [0.55, '#97cbff'],
      [0.62, '#ed94e6'],
      [0.74, hi],
      [1, lo],
    ])
  else
    stops(g, [
      [0, mid],
      [0.16, hi],
      [0.33, mid],
      [0.39, lo],
      [0.446, hi],
      [0.49, hot],
      [0.52, hi],
      [0.64, mid],
      [0.75, lo],
      [0.88, hi],
      [1, mid],
    ])
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  c.globalCompositeOperation = 'source-over'
  d.clearRect(0, 0, w, h)
  d.drawImage(plate.base, 0, 0)
  d.drawImage(metal, 0, 0)
  d.globalCompositeOperation = 'source-atop'
  let film = stops(d.createLinearGradient(x - dx, y - dy, x + dx, y + dy), [
    [0, '#140b1920'],
    [0.26, '#fff0'],
    [0.43, s.id === 'holo' ? '#78deff23' : '#fff0'],
    [0.49, s.id === 'holo' ? '#fff9' : s.id === 'ink' ? '#fff1' : '#fff2'],
    [0.55, s.id === 'holo' ? '#ff96e32b' : '#fff0'],
    [0.72, '#fff0'],
    [1, '#080c1e22'],
  ])
  d.fillStyle = film
  d.fillRect(0, 0, w, h)
  d.globalCompositeOperation = 'source-over'
  return target
}
/* 三、Physics Stage：柱面微弯、透视分片、可见面判定、整张卡的投影限幅 */
function pose(w, p, x, y, a, b, l) {
  p = sat(p)
  let H = 900 + 140 * sat((600 - w) / 260),
    s = H / 900,
    e = sat(p * 1.45 + l * 0.25),
    r = -0.086 - 0.105 * e,
    d = 216 * s * (1 - 0.27 * e),
    deck = [481 - 209 * e, H * 0.48, d, r],
    R = 216 * s * (1 + 0.04 * p),
    ang = PI * p + 0.22 * a + 0.11 * x,
    c = Math.cos(ang),
    sn = Math.sin(ang),
    roll = -0.086 + 0.125 * p + 0.084 * x + 0.028 * a,
    cs = Math.cos(roll),
    ss = Math.sin(roll),
    cols = [],
    X = 481 + 185 * p + 136 * x,
    Y = H * (0.48 + 0.008 * p) + 160 * y - 23 * l,
    L = 1e5,
    T = L,
    U = -L,
    B = -L
  for (let i = 0; i <= 128; i++) {
    let t = i / 64 - 1,
      k = R * (0.057 * x + 0.03 * y + 0.043 * Math.sin(p * PI)) * (1 - t * t),
      z = R * t * sn + k * c,
      f = 1760 / (1760 - z),
      u = (R * t * c - k * sn) * f,
      v = (t * y * 9 + k * 0.32 - t * 12 * b) * f,
      h = R * 1.65 * f * (1 - 0.025 * b * b)
    cols.push({ u, v, h, z })
    for (let j of [-1, 1]) {
      let xx = u * cs - (v + h * j) * ss,
        yy = u * ss + (v + h * j) * cs
      L = Math.min(L, xx)
      U = Math.max(U, xx)
      T = Math.min(T, yy)
      B = Math.max(B, yy)
    }
  }
  let fit = Math.min(1, 928 / (U - L), (H - 72) / (B - T))
  L *= fit
  U *= fit
  B *= fit
  T *= fit
  X = Math.max(35 - L, Math.min(965 - U, X))
  Y = Math.max(35 - T, Math.min(H - 35 - B, Y))
  return { H, deck, X, Y, roll, cols, fit, box: [X + L, Y + T, 1000 - X - U, H - Y - B] }
}
function drive(start, dx, dy) {
  let pull = start ? Math.max(-dx, dy) : Math.max(Math.abs(dx), -dy),
    q = sat((pull - 18) / 298)
  return { p: start ? 1 - q : q, x: Math.tanh((dx - 185 * (start ? -q : q)) / 166), y: Math.tanh(dy / 191) }
}
function step(o, t, h) {
  let k = 1 - Math.exp(-15 * h)
  o.v += (176 * (t.p - o.p) - 23 * o.v) * h
  o.p += o.v * h
  let err = Math.abs(o.v) + Math.abs(t.p - o.p)
  for (let n of ['x', 'y', 'a', 'b', 'l']) {
    o[n] += (t[n] - o[n]) * k
    err += Math.abs(t[n] - o[n])
  }
  if (err < 0.001) {
    Object.assign(o, t, { v: 0 })
    return true
  }
  return false
}
function rest(open) {
  return { p: +!!open, x: 0, y: 0, a: 0, b: 0, l: 0 }
}
function stack(c, g, pack) {
  let [x, y, r, a] = g.deck,
    h = r * 1.65,
    s = pack.s,
    b = r * 0.106
  c.save()
  c.translate(x, y)
  c.rotate(a)
  c.save()
  c.shadowColor = '#130c0a85'
  c.shadowBlur = (26 * c.canvas.width) / 1000
  c.shadowOffsetY = (15 * c.canvas.width) / 1000
  rect(c, -r + 8, -h + 38, 2 * r, 2 * h, b)
  c.fillStyle = '#392b20'
  c.fill()
  c.restore()
  let edge = stops(c.createLinearGradient(-r, 0, r, 0), [
    [0, s.edge[0]],
    [0.05, s.edge[2]],
    [0.19, s.edge[1]],
    [0.6, s.edge[3]],
    [0.95, s.edge[2]],
    [1, s.edge[0]],
  ])
  for (let i = 20; i > 0; i--) {
    let t = i / 20,
      dx = t * 8 + Math.sin(i * 13) * 1.3,
      dy = t * 43
    c.fillStyle = i % 4 === 0 ? s.edge[3] : edge
    rect(c, -r + dx, -h + dy, r * 2, h * 2, b)
    c.fill()
    c.lineWidth = i % 4 === 0 ? 1.5 : 0.85
    c.strokeStyle = '#1c100caa'
    c.stroke()
  }
  c.drawImage(pack.rest, -r, -h, 2 * r, 2 * h)
  c.restore()
}
function bounds(g) {
  let [x, y, r, a] = g.deck,
    ex = r * (Math.abs(Math.cos(a)) + 1.65 * Math.abs(Math.sin(a))),
    ey = r * (1.65 * Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)))
  return Math.min(...g.box, x - ex, 1000 - x - ex - 20, y - ey, g.H - y - ey - 48)
}
function render(el, pack, w, o) {
  let { x, y, a, b, l } = o,
    p = sat(o.p),
    g = pose(w, p, x, y, a, b, l),
    c = ctx(el),
    k = el.width / 1000,
    ky = el.height / g.H,
    cols = g.cols,
    s = pack.s
  if (!(bounds(g) > 0)) throw Error('投影越界')
  c.setTransform(k, 0, 0, ky, 0, 0)
  c.clearRect(0, 0, 1000, g.H)
  c.imageSmoothingEnabled = true
  stack(c, g, pack)
  c.save()
  c.translate(g.X, g.Y)
  c.rotate(g.roll)
  c.scale(g.fit, g.fit)
  let first = cols[0],
    last = cols[128],
    mid = cols[64],
    spread = Math.abs(last.u - first.u),
    lift = l * 0.75 + Math.sin(PI * p)
  c.save()
  c.translate(4 + lift * 8, 7 + lift * 13)
  c.shadowBlur = (9 + 16 * lift) * k
  c.shadowOffsetY = 5 * k
  c.shadowColor = '#110a09a8'
  c.fillStyle = 'rgba(31,20,14,.23)'
  rect(c, Math.min(first.u, last.u) - 1, -mid.h + mid.v, spread + 2, mid.h * 2, Math.min(24, spread * 0.28))
  c.fill()
  c.restore()
  /* 下边与窄侧的厚卡纸；接近侧视时保留可见金属切口 */
  let edge = stops(c.createLinearGradient(0, -mid.h, 0, mid.h), [
    [0, s.edge[1]],
    [0.3, s.edge[3]],
    [0.7, s.edge[2]],
    [1, s.edge[0]],
  ])
  let near = first.z > last.z ? first : last,
    thick = 1.6 + 4.7 * Math.sin(p * PI)
  if (spread < 110) {
    path(
      c,
      [
        [near.u, near.v - near.h + 5],
        [near.u, near.v + near.h - 5],
      ],
      edge,
      thick,
    )
  } else {
    c.save()
    c.translate(1, 3.5)
    let L = first.u < last.u ? first : last,
      R = L === first ? last : first,
      rr = Math.min(24, spread * 0.09)
    c.beginPath()
    c.moveTo(L.u, L.v - L.h + rr)
    c.quadraticCurveTo(L.u, L.v - L.h, L.u + rr, L.v - L.h)
    c.lineTo(R.u - rr, R.v - R.h)
    c.quadraticCurveTo(R.u, R.v - R.h, R.u, R.v - R.h + rr)
    c.lineTo(R.u, R.v + R.h - rr)
    c.quadraticCurveTo(R.u, R.v + R.h, R.u - rr, R.v + R.h)
    c.lineTo(L.u + rr, L.v + L.h)
    c.quadraticCurveTo(L.u, L.v + L.h, L.u, L.v + L.h - rr)
    c.closePath()
    c.fillStyle = edge
    c.fill()
    c.restore()
  }
  /* 按深度由远至近绘制，局部导数决定正背；反向取样使正面不镜像 */
  let indices = Array.from({ length: 128 }, (_, i) => i)
  if (first.z > last.z) indices.reverse()
  let active = null,
    img = null
  for (let i of indices) {
    let u = cols[i],
      v = cols[i + 1],
      du = v.u - u.u,
      front = du < 0
    if (Math.abs(du) < 0.002) continue
    if (active !== front) {
      active = front
      img = !front && p === 0 && a === 0 && b === 0 && x === 0 && y === 0
        ? pack.rest
        : light(pack, front ? pack.ensureFront() : pack.back, lim(a + x * 0.7), lim(b + y * 0.75), p, pack.ensureMix())
    }
    let sw = img.width / 128,
      sx = (front ? 127 - i : i) * sw,
      hh = (u.h + v.h) / 2,
      top = (u.v + v.v) / 2 - hh,
      dx = Math.min(u.u, v.u),
      dw = Math.abs(du),
      pad = Math.min(0.76 / k, dw * 0.47)
    c.drawImage(img, sx, 0, sw, img.height, dx - pad * 0.5, top, dw + pad, hh * 2)
  }
  if (spread < 9)
    path(
      c,
      [
        [near.u, near.v - near.h + 4],
        [near.u, near.v + near.h - 4],
      ],
      edge,
      5.5,
    )
  c.restore()
  return g
}
/* 只对可拖动牌面建立透明命中区，边缘以外保持页面纵向滚动 */
function hotArea(hot, g) {
  let [left, top, right, bottom] = g.box
  let width = Math.max(50, 1000 - right - left),
    height = g.H - bottom - top
  hot.style.left = Math.max(0, Math.min(1000 - width, left)) * 0.1 + '%'
  hot.style.top = (top / g.H) * 100 + '%'
  hot.style.width = width / 10 + '%'
  hot.style.height = (height / g.H) * 100 + '%'
}
const css = `:host{display:block;min-width:0;max-width:680px;contain:content}*{box-sizing:border-box}section{--paper:#f4f0e6;--ink:#203d38;--dim:#696457;--rule:#b2a58c80;--bar:#23473e;--on:#fff8df;background:var(--paper);color:var(--ink);font:14px/1.65 system-ui,sans-serif;padding:14px 16px 17px;overflow:hidden;overflow-wrap:anywhere;touch-action:pan-y;border-radius:10px}section.dark{--paper:#192425;--ink:#efe5ce;--dim:#c1bda9;--rule:#d6c29255;--bar:#e0c799;--on:#21332f;color-scheme:dark}section.quiet{padding:6px 8px;background:transparent}section.stream{padding:5px 5px 10px;border-radius:4px}.meta,.controls{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:space-between}.meta{font-size:12px;letter-spacing:.1em;color:var(--dim);padding:0 2px 10px;border-bottom:1px solid var(--rule)}.quiet .meta,.stream .meta{display:none}.stage{position:relative;width:100%;max-width:100%;margin:auto;isolation:isolate;touch-action:pan-y}.stream .stage{max-width:400px}.stage:before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse at 50% 50%,#ad905624,transparent 69%);z-index:-1}.quiet .stage:before{display:none}canvas{display:block;width:100%;height:100%;pointer-events:none}.hot{position:absolute;left:22%;top:8%;width:53%;height:82%;border:none;touch-action:none;cursor:grab;padding:0;background:transparent;-webkit-tap-highlight-color:transparent;border-radius:7%;user-select:none;-webkit-user-select:none}.hot:active{cursor:grabbing}.hot:focus-visible,button:focus-visible,article:focus-visible{outline:2px solid var(--ink);outline-offset:3px}.controls{justify-content:center;border-top:1px solid var(--rule);padding-top:13px}.controls button{font:inherit;padding:7px 19px;min-height:40px;border-radius:24px;background:none;color:var(--ink);border:1px solid var(--rule);cursor:pointer}.controls .main{background:var(--bar);border-color:var(--bar);color:var(--on)}.msg{text-align:center;color:var(--dim);font-size:12px;margin:0 0 9px}.stream .msg{margin:3px}.stream .controls{padding-top:7px}.stream .controls button{font-size:13px;padding:4px 15px;min-height:34px}article{font:16px/1.95 ${serif};margin:16px auto 0;padding:8px 6px 0;max-block-size:21em;overflow:auto;white-space:pre-wrap;user-select:text;scrollbar-width:thin}article h3{font:600 1.4em/1.5 ${serif};margin:0 0 .3em}article p{margin:.5em 0 0}article div{font:13px/1.7 system-ui,sans-serif;color:var(--dim)}.plain article{margin:0;padding:10px;max-block-size:none}.fallback{position:absolute;inset:9% 27%;display:grid;place-items:center;border:6px double #c6ac70;background:repeating-linear-gradient(45deg,#143934 0 8px,#25483d 8px 9px);color:#e8c887;font:52px Georgia;border-radius:12px;box-shadow:3px 8px 0 #aa8a5e,5px 11px 16px #21170f47;transform:rotate(-5deg);pointer-events:none}.warn{color:var(--dim);text-align:center;font-size:12px}[hidden]{display:none!important}@media(max-width:420px){section{padding:9px 5px}.meta{padding-inline:6px}}`
/* 生命周期：挂载、懒初始化、热更新、交互提交、可见性与资源回收 */
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  if (!root || !root.appendChild) throw TypeError('需要一个容器')
  let host = document.createElement('div')
  root.appendChild(host)
  let shadow = host.attachShadow({ mode: 'open' }),
    style = document.createElement('style')
  style.textContent = css
  shadow.append(style)
  function add(tag, cls, parent) {
    let el = document.createElement(tag)
    el.className = cls
    parent.append(el)
    return el
  }
  let box = add('section', '', shadow),
    meta = add('div', 'meta', box),
    tag = add('span', '', meta),
    badge = add('span', '', meta),
    stage = add('div', 'stage', box),
    fallback = add('div', 'fallback', stage),
    hot = add('button', 'hot', stage),
    msg = add('div', 'msg', box),
    tools = add('div', 'controls', box),
    toggle = add('button', 'main', tools),
    reset = add('button', '', tools),
    article = add('article', '', box),
    warn = add('div', 'warn', box)
  fallback.textContent = '✧'
  msg.setAttribute('role', 'status')
  msg.id = 'tarot-help'
  hot.setAttribute('aria-describedby', msg.id)
  box.setAttribute('aria-label', '互动牌叠')
  hot.type = reset.type = toggle.type = 'button'
  reset.textContent = '复原'
  article.setAttribute('aria-label', '牌面文本')
  article.tabIndex = 0
  warn.setAttribute('role', 'status')
  let props = {},
    s,
    f,
    open = false,
    read = false,
    dead = false,
    visible = false,
    plain = false,
    quiet = false,
    pending = null,
    drag = null,
    raf = 0,
    last = 0,
    observer = null,
    resize = null,
    canvas = null,
    pack = null,
    dirty = true,
    w = 0,
    rev = 0,
    images = {},
    started = false,
    errors = [],
    o = { ...rest(false), v: 0 },
    target = rest(false),
    listeners = []
  let mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  let reduced = () => !!props.reducedMotion || !!mq?.matches
  function on(el, name, fn, opt) {
    el.addEventListener(name, fn, opt)
    listeners.push(() => el.removeEventListener(name, fn, opt))
  }
  function note() {
    warn.hidden = !errors.length
    warn.textContent = errors.length ? '图像无法使用，已回退：' + errors.join('、') : ''
  }
  function text() {
    article.replaceChildren()
    let [name, dir, keys, body] = f
    for (let [v, t] of [
      [name, 'h3'],
      [dir, 'div'],
      [keys, 'div'],
      [body, 'p'],
    ])
      if (v) add(t, '', article).textContent = v
  }
  function label() {
    let busy = !!drag || pending !== null
    badge.textContent = read ? '已读' : '未读'
    tag.textContent = s.labels.header || ''
    toggle.textContent = open ? '收回牌叠' : read ? '再次抽牌' : '抽取并翻开'
    hot.setAttribute('aria-label', open ? '收回牌面' : read ? '重开已读牌' : '抽取并翻开指定牌')
    hot.setAttribute('aria-pressed', String(open))
    toggle.setAttribute('aria-expanded', String(open))
    msg.textContent = busy
      ? drag
        ? '拖动翻面 · 松开回弹'
        : pending
          ? '翻开中'
          : '收回中'
      : open
        ? [f[1], read ? '已读' : '', reduced() ? '点击收回' : '轻拖看箔光 · 向左收回'].filter(Boolean).join(' · ')
        : read
          ? '已读 · 可再次抽取'
          : reduced()
            ? '点击直接翻开'
            : '轻触或拖出顶牌'
    article.hidden = !(plain || open) || !f.some(Boolean)
    if (plain) badge.textContent = '纯文本'
  }
  function stop() {
    if (raf) frames.cancelAnimationFrame(raf)
    raf = 0
    last = 0
  }
  function release() {
    let d = drag
    drag = null
    if (d && hot.hasPointerCapture?.(d.id)) hot.releasePointerCapture(d.id)
  }
  function free() {
    pack?.destroy()
    pack = null
    if (canvas) {
      drop(canvas)
      canvas.remove()
      canvas = null
    }
    fallback.hidden = false
    dirty = true
  }
  function fail(e) {
    stop()
    release()
    pending = null
    plain = true
    stage.hidden = tools.hidden = msg.hidden = true
    box.classList.add('plain')
    free()
    label()
    warn.hidden = false
    warn.textContent = '绘制不可用，已显示纯文本：' + String(e.message || e)
  }
  function load() {
    if (started) return
    started = true
    let token = rev
    for (let key of ['body', 'emblem']) {
      let v = props.textures?.[key]
      if (v == null || v === '') continue
      decode(v)
        .then((img) => {
          if (dead || token !== rev) return
          images[key] = img
          dirty = true
          request()
        })
        .catch(() => {
          if (dead || token !== rev) return
          errors.push(key)
          note()
        })
    }
  }
  function measure() {
    if (dead || plain || !visible) return false
    let width = stage.getBoundingClientRect().width
    if (!(width > 0)) return false
    w = Math.min(680, width)
    let h = 900 + 140 * sat((600 - w) / 260),
      scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
      cw = Math.round(w * scale),
      ch = Math.round((cw * h) / 1000)
    stage.style.aspectRatio = '1000 / ' + h
    if (!canvas) {
      canvas = sheet(cw, ch)
      canvas.setAttribute('aria-hidden', 'true')
      stage.prepend(canvas)
    }
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
    }
    return true
  }
  function paint() {
    if (!visible || plain || dead || !canvas || !w) return
    try {
      load()
      if (dirty || !pack) {
        pack?.destroy()
        pack = null
        const q = props.plateScale || 1
        try {
          pack = build(s, f, props.artwork ? { face: props.artwork, ...images } : images, q, props.prepared)
          props.prepared = null
        } catch (e) {
          if (!Object.keys(images).length) throw e
          errors.push('纹理')
          images = {}
          note()
          pack = build(s, f, images, q)
        }
        light(pack, pack.back, -0.16, 0.13, 0, pack.rest)
        dirty = false
      }
      let g = render(canvas, pack, w, o)
      hotArea(hot, g)
      fallback.hidden = true
    } catch (e) {
      fail(e)
    }
  }
  function finish() {
    if (pending === null || dead || plain) return
    let end = pending
    pending = null
    let changed = open !== end
    open = end
    read = read || open
    label()
    if (changed) {
      article.scrollTop = 0
      let next = { ...(props.state || {}), open, read }
      props.state = next
      if (typeof props.onStateChange === 'function') props.onStateChange({ ...next })
    }
  }
  function frameTick(now) {
    raf = 0
    if (!visible || plain || dead) return
    let done = false
    if (reduced()) {
      Object.assign(o, target, { v: 0 })
      done = true
    } else {
      let dt = last ? Math.min(0.04, (now - last) / 1000) : 1 / 60
      for (let j = 0; j < 3; j++) done = step(o, target, dt / 3)
    }
    last = now
    paint()
    if (done) {
      last = 0
      finish()
    } else request()
  }
  function request() {
    if (!dead && visible && !plain && !raf) raf = frames.requestAnimationFrame(frameTick)
  }
  function sync() {
    if (plain || dead || !visible) return
    try {
      if (measure()) {
        paint()
        if (pending !== null || drag || Object.keys(target).some((k) => target[k] !== o[k])) request()
      }
    } catch (e) {
      fail(e)
    }
  }
  function go(value) {
    if (plain || dead) return
    release()
    pending = !!value
    target = rest(value)
    label()
    if (reduced()) {
      stop()
      Object.assign(o, target, { v: 0 })
      paint()
      finish()
    } else request()
  }
  function change() {
    go(!(pending ?? open))
  }
  function cancel() {
    release()
    target = rest(open)
    pending = null
    label()
    request()
  }
  function begin(e) {
    if (plain || pending !== null || drag || e.button !== 0 || e.isPrimary === false || reduced()) return
    let b = stage.getBoundingClientRect()
    if (!b.width) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, k: 1000 / b.width, max: 0, start: open }
    try {
      hot.setPointerCapture(e.pointerId)
    } catch (_) {
      drag = null
      return
    }
    if (e.cancelable) e.preventDefault()
    Object.assign(target, { l: 1 })
    label()
    request()
  }
  function move(e) {
    if (plain || reduced() || pending !== null) return
    if (!drag) {
      if (e.pointerType === 'mouse' && !quiet) {
        let r = hot.getBoundingClientRect()
        target.a = lim((2 * (e.clientX - r.left)) / r.width - 1) * 0.72
        target.b = lim((2 * (e.clientY - r.top)) / r.height - 1) * 0.74
        request()
      }
      return
    }
    if (e.pointerId !== drag.id) return
    if (e.cancelable) e.preventDefault()
    let dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    drag.max = Math.max(drag.max, Math.hypot(dx, dy))
    let d = drive(drag.start, dx * drag.k, dy * drag.k)
    target = { ...d, a: lim((dx * drag.k) / 143), b: lim((dy * drag.k) / 133), l: 1 }
    request()
  }
  function end(e) {
    if (!drag || e.pointerId !== drag.id) return
    move(e)
    let to = drag.max < 6 ? !drag.start : target.p >= 0.5
    go(to)
  }
  on(hot, 'pointerdown', begin)
  on(hot, 'pointermove', move)
  on(hot, 'pointerup', end)
  on(hot, 'pointercancel', () => {
    if (drag) cancel()
  })
  on(hot, 'lostpointercapture', () => {
    if (drag) cancel()
  })
  on(hot, 'pointerleave', () => {
    if (!drag && pending === null) {
      target = rest(open)
      request()
    }
  })
  on(hot, 'click', (e) => {
    if (reduced() || e.detail === 0 || !window.PointerEvent) change()
  })
  on(toggle, 'click', change)
  on(reset, 'click', () => go(false))
  on(box, 'keydown', (e) => {
    if (plain || e.altKey || e.metaKey || e.ctrlKey || e.repeat) return
    if (e.key === 'Escape') go(false)
    else if (e.target !== article && ['ArrowUp', 'ArrowRight', 'ArrowLeft', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      go(e.key === 'ArrowRight' || e.key === 'ArrowUp')
    }
  })
  /* Enter 与空格使用原生 button 的 click 语义；触摸仅在 hot 上捕获。 */
  let inView = false
  function visibility() {
    let v = inView && !document.hidden && !dead
    if (v === visible) return
    visible = v
    if (!v) {
      stop()
      if (drag) cancel()
    } else sync()
  }
  function probe() {
    let r = host.getBoundingClientRect()
    inView = !observer || (r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth)
    visibility()
  }
  on(document, 'visibilitychange', visibility)
  if (mq?.addEventListener)
    on(mq, 'change', () => {
      if (drag) cancel()
      request()
    })
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver((es) => {
      if (dead) return
      inView = es[es.length - 1].isIntersecting
      visibility()
    })
    observer.observe(host)
  }
  if ('ResizeObserver' in window) {
    let old = -1
    resize = new ResizeObserver((es) => {
      let width = es[0]?.contentRect.width
      if (width !== old) {
        old = width
        sync()
      }
    })
    resize.observe(stage)
  } else on(window, 'resize', sync)
  function update(next = {}) {
    if (dead) return
    let before = f,
      old = s,
      wasPlain = plain,
      oldTextures = props.textures
    props = { ...props, ...next }
    s = skinOf(props.skin || {})
    f = fields(props.fields)
    plain = !!props.plain
    quiet = props.mode === 'quiet'
    let different = !before || f.some((v, i) => v !== before[i]),
      replace = different || Object.prototype.hasOwnProperty.call(next, 'state')
    if (different && !Object.prototype.hasOwnProperty.call(next, 'state')) props.state = {}
    if (replace || wasPlain !== plain) {
      release()
      stop()
      pending = null
      open = !!props.state?.open
      read = !!props.state?.read || open
      target = rest(open)
      o = { ...target, v: 0 }
    }
    if (
      oldTextures !== props.textures ||
      plain !== wasPlain ||
      Object.prototype.hasOwnProperty.call(next, 'textures')
    ) {
      rev++
      images = {}
      errors = []
      started = false
      dirty = true
    }
    dirty = dirty || different || !old || JSON.stringify(old) !== JSON.stringify(s)
    box.className =
      (props.dark ? 'dark ' : '') +
      (plain ? 'plain ' : '') +
      (quiet ? 'quiet' : props.mode === 'stream' ? 'stream' : 'book')
    stage.hidden = tools.hidden = msg.hidden = plain
    stage.style.aspectRatio = '1000 / 980'
    if (different || replace || wasPlain !== plain) text()
    label()
    note()
    if (plain) {
      free()
      return
    }
    if (reduced() && drag) cancel()
    if (visible) sync()
    else probe()
  }
  function dispose() {
    if (dead) return
    dead = true
    rev++
    stop()
    release()
    observer?.disconnect()
    resize?.disconnect()
    listeners.splice(0).forEach((fn) => fn())
    free()
    host.remove()
    images = {}
    props = {}
    f = []
    s = null
  }
  update(initialProps)
  return { update, dispose }
}
