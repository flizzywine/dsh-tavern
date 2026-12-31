// universal-archive-folder.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

// 一、微纹理预设。所有长度均为印版坐标，场景与题材无关。
const { PI, sin, cos, abs, min, max, round, ceil, floor, hypot, sqrt, exp } = Math,
  T = 2 * PI,
  W = 800,
  H = 960
const clamp = (x, a = 0, b = 1) => min(b, max(a, x)),
  mix = (a, b, t) => a + (b - a) * t
function smooth(a, b, x) {
  let u = clamp((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}
const song = '"Songti SC","Noto Serif CJK SC","Source Han Serif SC",STSong,SimSun,serif',
  mono = '"Courier New",monospace',
  sans = 'system-ui,"PingFang SC","Microsoft YaHei",sans-serif'
const names = {
  kraft: '牛皮档案',
  cotton: '旧棉纸夹',
  leather: '深色植鞣皮+纸',
  white: '现代白卡',
  night: '暗夜烫金',
}
const preset = (v) => Object.keys(names).find((k) => k === v || names[k] === v) || 'kraft'
const materials = {
  kraft: {
    face: ['#e1bc7e', '#c69759', '#b27c44'],
    grain: 'bast',
    lining: 'pulp',
    sheet: '#f8eccf',
    ink: '#37281d',
    red: '#892c20',
    metal: '#b88239',
    cord: '#853729',
    bend: 1.06,
    shine: 0.16,
  },
  cotton: {
    face: ['#e8dec3', '#d5c7a5', '#c7b58f'],
    grain: 'weave',
    lining: 'laid',
    sheet: '#f7eed5',
    ink: '#253f3b',
    red: '#9c3823',
    metal: '#988054',
    cord: '#2a5149',
    bend: 1.34,
    shine: 0.12,
  },
  leather: {
    face: ['#673a29', '#422117', '#2b1612'],
    grain: 'hide',
    lining: 'pulp',
    sheet: '#f6e6c8',
    ink: '#f2d19a',
    red: '#a93220',
    metal: '#b78547',
    cord: '#a88554',
    bend: 0.74,
    shine: 0.38,
    hinged: true,
    foil: true,
  },
  white: {
    face: ['#f9fbfc', '#ecf0f0', '#d8e0e3'],
    grain: 'card',
    lining: 'vellum',
    sheet: '#fafbf9',
    ink: '#1b3948',
    red: '#ad3829',
    metal: '#778991',
    cord: '#425c65',
    bend: 0.9,
    shine: 0.27,
    hinged: true,
    modern: true,
  },
  night: {
    face: ['#202d42', '#121d33', '#0b1122'],
    grain: 'linen',
    lining: 'laid',
    sheet: '#f3ead5',
    ink: '#edc87e',
    red: '#91362a',
    metal: '#bf9348',
    cord: '#ba8840',
    bend: 0.83,
    shine: 0.32,
    foil: true,
  },
}
const defaults = { header: '档 案', stamp: '机 密', seal: '封 存', subtitle: 'A R C H I V E' }
function parseArchive(raw) {
  let a = String(raw)
    .trim()
    .replace(/^【|】$/g, '')
    .split(/[｜|]/)
    .map((v) => v.trim())
  if (a.shift() !== '档案') return null
  let skin = { labels: {} },
    keys = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副题: 'subtitle' }
  while (a.length) {
    let m = /^(风格|抬头|印章|封条|徽章|副题)\s*[=＝]\s*([\s\S]*)$/.exec(a[a.length - 1])
    if (!m) break
    a.pop()
    let [, k, v] = m
    if (k === '风格') skin.preset = preset(v)
    else if (k === '徽章') skin.emblem = v
    else skin.labels[keys[k]] = v
  }
  let [title = '', number = '', body = '', note = ''] = a
  return { fields: [title, number, body, note], skin }
}
function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function canvas(w, h) {
  let c = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  c.width = round(w)
  c.height = round(h)
  return c
}
function plate(w, h, fn, d = 1.2) {
  let c = canvas(w * d, h * d),
    g = c.getContext('2d')
  g.scale(c.width / w, c.height / h)
  g.lineCap = g.lineJoin = 'round'
  fn(g)
  return c
}
function free(c) {
  if (c?.close) return c.close()
  if (c) c.width = c.height = 0
}
function at(g, x, y, a, fn, sx = 1, sy = sx) {
  g.save()
  g.translate(x, y)
  g.rotate(a)
  g.scale(sx, sy)
  fn()
  g.restore()
}
function alpha(g, v, fn) {
  g.save()
  g.globalAlpha *= clamp(v)
  fn()
  g.restore()
}
function grad(g, x, y, u, v, ...cs) {
  let q = g.createLinearGradient(x, y, u, v)
  cs.forEach((c, i) => q.addColorStop(i / (cs.length - 1), c))
  return q
}
function box(g, x, y, w, h, c) {
  g.fillStyle = c
  g.fillRect(x, y, w, h)
}
function path(g, p, f, s, b = 1) {
  if (typeof p === 'string') p = new Path2D(p)
  if (f) {
    g.fillStyle = f
    g.fill(p)
  }
  if (s) {
    g.strokeStyle = s
    g.lineWidth = b
    g.stroke(p)
  }
  return p
}
function line(g, x, y, u, v, s, b = 1) {
  let p = new Path2D()
  p.moveTo(x, y)
  p.lineTo(u, v)
  path(g, p, null, s, b)
}
function oval(g, x, y, r, t, c, s, b = 1) {
  let p = new Path2D()
  p.ellipse(x, y, r, t, 0, 0, T)
  return path(g, p, c, s, b)
}
function frame(g, x, y, w, h, c, b = 1) {
  g.strokeStyle = c
  g.lineWidth = b
  g.strokeRect(x, y, w, h)
}
function clip(g, p, fn) {
  g.save()
  g.clip(p)
  fn()
  g.restore()
}
function type(g, t, x, y, z, c, limit = 1000, font = song, weight = 600, align = 'center') {
  if (!t) return
  g.save()
  g.font = `${weight} ${z}px ${font}`
  g.textAlign = align
  g.textBaseline = 'middle'
  g.fillStyle = c
  g.fillText(t, x, y, limit)
  g.restore()
}
function shadow(g, blur, y, fn, x = 2, color = '#1c100e60') {
  g.save()
  let s = hypot(g.getTransform().a, g.getTransform().b)
  g.shadowColor = color
  g.shadowBlur = blur * s
  g.shadowOffsetX = x * s
  g.shadowOffsetY = y * s
  fn()
  g.restore()
}
// 惰性共享：只缓存有限种无剧情、无上传内容的灰度纹片，不缓存任何实例的整张图板。
const tiles = new Map()
function tile(id) {
  if (tiles.has(id)) return tiles.get(id)
  let r = random(363 + id.charCodeAt(0) * 107 + id.length),
    N = 288
  let c = plate(
    N,
    N,
    (g) => {
      const fine = id === 'card' || id === 'vellum',
        fiber = id === 'bast' || id === 'pulp' || id === 'laid'
      if (id === 'hide')
        for (let i = 0; i < 2400; i++) {
          let x = r() * N,
            y = r() * N,
            w = 1 + r() * 5
          at(g, x, y, r() * 3, () => {
            oval(g, 0, 1, w, w * 0.6, '#ffdab41d')
            oval(g, 0, 0, w, w * 0.6, '#15080548', '#170b062c', 0.6)
          })
        }
      if (id === 'weave' || id === 'linen' || id === 'laid') {
        let pitch = id === 'laid' ? 4 : 3
        for (let i = 0; i < N; i += pitch) {
          line(g, 0, i, N, i, '#2817061a', 1)
          line(g, 0, i + 1, N, i + 1, '#fff8d926', 0.8)
          if (id !== 'laid' || i % 48 === 0) {
            line(g, i, 0, i, N, '#180d0c21', 0.8)
            line(g, i + 0.8, 0, i + 0.8, N, '#fff7d829', 0.75)
          }
        }
      }
      if (id === 'card') for (let i = -N; i < N; i += 4) line(g, i, 0, i + N, N, '#8399a110', 0.6)
      for (let i = 0; i < 13500; i++) {
        let x = r() * N,
          y = r() * N,
          a = r() * T,
          l = fiber && i % 9 === 0 ? r() * 10 + 1 : r() * 1.5
        g.globalAlpha = (fine ? 0.085 : id === 'bast' ? 0.26 : 0.16) * r()
        line(
          g,
          x,
          y,
          x + cos(a) * l,
          y + sin(a) * l * (fiber ? 0.4 : 1),
          r() < 0.49 ? '#170e08' : '#fffde5',
          0.4 + r(),
        )
      }
    },
    1,
  )
  tiles.set(id, c)
  return c
}
function grain(g, id, w, h, strength) {
  alpha(g, strength, () => box(g, 0, 0, w, h, g.createPattern(tile(id), 'repeat')))
}
function photo(g, img, x, y, w, h, fit = false) {
  if (!img) return false
  try {
    let a = img.naturalWidth || img.width,
      b = img.naturalHeight || img.height,
      k = (fit ? min : max)(w / a, h / b)
    if (!(a * b > 0)) return false
    let p = new Path2D()
    p.rect(x, y, w, h)
    clip(g, p, () => g.drawImage(img, x + (w - a * k) / 2, y + (h - b * k) / 2, a * k, b * k))
    return true
  } catch {
    return false
  }
}
// 异步解码不接管宿主位图所有权；字符串仅允许内联和对象地址。
async function decode(v) {
  try {
    if (typeof v === 'string') {
      if (!isLocalImageUrl(v)) return null
      let img = new Image()
      img.src = v
      v = img
    }
    if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) return v.width && v.height ? v : null
    if (v instanceof HTMLImageElement) {
      if (!v.complete || !v.naturalWidth) await v.decode()
      return v.naturalWidth ? v : null
    }
  } catch {}
  return null
}
function stock(g, S, w, h, paper = false, inside = false) {
  let m = S.m,
    r = random(177 + w + h),
    id = paper ? m.lining : m.grain
  box(g, 0, 0, w, h, paper ? m.sheet : grad(g, 0, 0, w * 0.75, h * 1.2, ...m.face))
  let custom = photo(g, paper ? S.images.paper : S.images.cover, 0, 0, w, h)
  if (inside) box(g, 0, 0, w, h, '#130b0923')
  grain(g, id, w, h, custom ? 0.59 : paper ? 0.54 : 1)
  if (!m.modern) {
    for (let i = 0; i < (paper ? 28 : 60); i++) {
      let x = w * r(),
        y = h * r(),
        d = 15 + r() * 100,
        q = g.createRadialGradient(x, y, 0, x, y, d)
      q.addColorStop(0, i % 2 ? '#fff5d50c' : '#4119000d')
      q.addColorStop(1, '#60360000')
      box(g, x - d, y - d, d * 2, d * 2, q)
    }
  }
  // 上传的平面印花在底层；压边、折线、磨白和掠射光仍在上面。
  box(g, 0, 0, w, h, grad(g, 0, 0, w, h, '#ffffff13', '#ffffff00', '#4420060d'))
  for (let i = 0; i < 4; i++)
    at(g, [0, w, w, 0][i], [0, 0, h, h][i], (i * PI) / 2, () => {
      let L = i % 2 ? h : w
      box(g, 0, 0, L, 13, grad(g, 0, 0, 0, 13, '#2c130a35', '#61390d0c', '#54230000'))
      line(g, 0, 2, L, 2, '#fff7e675', 1.4)
      for (let j = 0; j < L / 3; j++) {
        let x = r() * L
        line(
          g,
          x,
          0.6,
          x + r() * 6,
          r() * (m.modern ? 1 : 4),
          r() < 0.5 ? '#fffbe88c' : '#54260640',
          0.4 + r() * 1.3,
        )
      }
    })
  if (!paper && m.grain === 'hide') {
    g.save()
    g.setLineDash([6, 5])
    frame(g, 13, 14, w - 26, h - 28, '#190903ac', 3)
    frame(g, 13, 13, w - 26, h - 28, '#e8ba83ad', 1.5)
    g.restore()
  }
  if (paper && custom) box(g, 26, 24, w - 52, h - 48, 'rgba(255,252,238,.84)')
  return custom
}
// 二、公共矢量徽章。轮廓使用归一化局部坐标，不依赖字体或图片。
const badges = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
function badge(g, id, img, x, y, R, ink) {
  if (!img && id === 'none') return
  at(
    g,
    x,
    y,
    0,
    () => {
      if (photo(g, img, -39, -39, 78, 78, true)) return
      let pen = (p, b = 3, f = null) => path(g, p, f, ink, b),
        ring = (r, b = 2) => oval(g, 0, 0, r, r, null, ink, b)
      if (id === 'none') return
      if (id === 'star' || id === 'compass') {
        let n = id === 'star' ? 5 : 8
        for (let j = 0; j < n; j++)
          at(g, 0, 0, (j * T) / n, () => {
            let l = n === 8 && j % 2 ? 25 : 40,
              d = n === 8 ? 7 : 14
            pen(`M0 ${-l}L${d} -6L0 0L${-d} -6Z`, 1.6)
            path(g, `M0 ${-l}L${d} -6L0 0Z`, ink)
          })
        if (n === 8) ring(26, 1.1)
      }
      if (id === 'anchor') {
        oval(g, 0, -29, 7, 7, null, ink, 4)
        pen('M0 -21V34 M-18 -12H18 M-32 6Q-27 30 0 34Q27 30 32 6', 5)
        path(g, 'M-38 16L-32 -3L-20 11Z M38 16L32 -3L20 11Z', ink)
      }
      if (id === 'wing') {
        pen(
          'M-31 -19Q-15 -34 16 -11L38 -20Q26 -2 12 1L28 0Q12 14 2 12L13 15Q-5 29 -20 12L-35 25L-26 2Q-23 -14 -31 -19Z',
          3,
        )
        pen('M-20 11Q-16 -13 11 -5M-15 14Q-9 3 11 1M-9 16L3 12', 2)
      }
      if (id === 'crown') {
        pen('M-28 17L-36 -19L-14 0L0 -29L14 0L36 -19L28 17Z M-27 25H27', 4)
        for (let i = -1; i <= 1; i++) oval(g, i * 36, i ? -22 : -32, 4, 4, ink)
        path(g, 'M0 -12L7 1L0 11L-7 1Z', ink)
      }
      if (id === 'seal') {
        ring(34)
        for (let i = 0; i < 8; i++) at(g, 0, 0, (i * PI) / 4, () => pen('M0 0Q-17 -16 0 -29Q17 -16 0 0', 2))
        ring(9, 4)
      }
      if (id === 'gear') {
        for (let i = 0; i < 10; i++) at(g, 0, 0, (i * T) / 10, () => box(g, -5, -37, 10, 12, ink))
        ring(24, 10)
        ring(10, 4)
      }
      if (id === 'crest') {
        pen('M0 -36Q14 -23 31 -25Q34 19 0 37Q-34 19 -31 -25Q-14 -23 0 -36Z', 4)
        path(g, 'M0 -27L22 -19V-2H0V27Q-20 12 -22 -2H0Z', ink)
      }
    },
    R / 40,
  )
}
function guilloche(g, x, y, r, ink) {
  at(g, x, y, 0, () => {
    for (let i = 0; i < 6; i++) {
      let p = new Path2D()
      for (let j = 0; j <= 432; j++) {
        let t = (j * T) / 432,
          d = r * (0.87 + 0.085 * sin(t * 24 + i * 0.57))
        p.lineTo(cos(t) * d, sin(t) * d)
      }
      path(g, p, null, ink, 0.65)
    }
    for (let d of [1, 0.74]) oval(g, 0, 0, d * r, d * r, null, ink, 1.3)
    for (let i = 0; i < 48; i++)
      at(g, 0, 0, (T * i) / 48, () => line(g, 0, -r - 2, 0, -r - (i % 6 ? 4 : 8), ink, 1.2))
  })
}
// 三、离屏图板。段落先按真实字体排版；仅光栅化当页，其余页只保留行数据。
function wrap(g, text, width, font) {
  g.font = font
  let out = [],
    tail = /^[，。；：！？、）》」』】…,.!?:;%\])”’]/u,
    head = /[（《「『【(“‘]$/u
  for (let par of text.replace(/\r\n?/g, '\n').split('\n')) {
    let buf = ''
    for (let ch of Array.from(par.trim())) {
      let next = buf + ch
      if (buf && g.measureText(next).width > width) {
        let back = ''
        if (tail.test(ch) && g.measureText(next).width < width + g.measureText(ch).width + 1) {
          out.push(next)
          buf = ''
          continue
        }
        let t = /[A-Za-z0-9_’-]+$/.exec(buf)
        if (t && t.index > 0 && /[A-Za-z0-9_]/.test(ch)) {
          back = t[0]
          buf = buf.slice(0, t.index)
        } else if (head.test(buf) && buf.length > 1) {
          back = buf.slice(-1)
          buf = buf.slice(0, -1)
        }
        out.push(buf.trimEnd())
        buf = back + ch.trimStart()
      } else buf = next
    }
    if (buf.trim()) out.push(buf.trimEnd())
  }
  return out
}
function layout(S) {
  let c = canvas(1, 1),
    g = c.getContext('2d'),
    [title, no, body, note] = S.fields,
    f = S.m.modern ? sans : song,
    rows = [],
    pages = [],
    total = 0
  function add(text, kind, z, dy, font, weight) {
    if (!text) return
    let face = `${weight} ${z}px ${font}`,
      arr = wrap(g, text, 493, face)
    arr.forEach((t, i) =>
      rows.push({ t, kind, z, dy, font, weight, w: min(530, g.measureText(t).width), gap: i === 0 ? 10 : 0 }),
    )
  }
  add(title, 'title', 38, 54, f, 700)
  add(no, 'number', 23, 36, mono, 600)
  add(body, 'body', 31, 46, f, 500)
  add(note, 'note', 28, 43, f, 600)
  let y = 91,
    lines = []
  function flush() {
    let bodyLines = lines.filter((l) => l.kind === 'body'),
      masks = []
    if (bodyLines.length) {
      let n = min(3, ceil(bodyLines.length / 3))
      for (let i = 0; i < n; i++) {
        let l = bodyLines[floor(((i + 0.5) * bodyLines.length) / n)]
        let b = { id: total++, x: 50, y: l.y - 19, w: clamp(l.w + 19, 92, 545), h: 38 }
        l.mask = b
        masks.push(b)
      }
    }
    pages.push({ lines, masks })
    lines = []
    y = 91
  }
  for (let l of rows) {
    if (y + l.gap + l.dy > 575) flush()
    y += l.gap
    l.y = y + l.dy / 2
    lines.push(l)
    y += l.dy
  }
  flush()
  free(c)
  return { pages, total }
}
function foil(g, m, w, h) {
  return m.foil ? grad(g, 0, 0, w, h, '#a47538', '#f4d990', '#fff2be', '#b68542', '#f6dc99', '#c99653') : m.ink
}
function stamp(g, text, x, y, m) {
  if (!text) return
  at(g, x, y, -0.135, () => {
    let c = m.foil ? '#f0c584' : m.red
    alpha(g, 0.85, () => {
      frame(g, -78, -30, 156, 60, c, 4)
      frame(g, -72, -24, 144, 48, c, 1.3)
      type(g, text, 0, 2, 32, c, 130, song, 700)
      let r = random(89)
      for (let i = 0; i < 125; i++)
        box(g, r() * 156 - 78, r() * 60 - 30, 1 + r() * 4, 1.4, m.foil ? '#46281866' : '#fff0d04d')
    })
  })
}
const flapShape = 'M0 0H700V122Q700 144 676 151L412 232Q350 245 288 232L24 151Q0 144 0 122Z'
function flapPlate(S, reverse) {
  return plate(700, 240, (g) => {
    let m = S.m,
      l = S.labels,
      p = new Path2D(flapShape),
      c = foil(g, m, 700, 210)
    clip(g, p, () => {
      let custom = stock(g, S, 700, 240, false, reverse)
      path(g, p, null, '#190c0970', 7)
      path(g, p, null, '#fff1ba87', 2)
      for (let j of [0, 5]) {
        g.save()
        g.translate(0, -13 - j)
        if (m.grain === 'hide') g.setLineDash([6, 5])
        alpha(g, 0.65, () => path(g, p, null, j ? '#fff9ce6e' : c, j ? 1 : 1.6))
        g.restore()
      }
      box(g, 0, 0, 700, 32, grad(g, 0, 0, 0, 32, '#321c14a3', '#fffae024', '#38200e00'))
      if (reverse) {
        for (let i = 0; i < 4; i++) line(g, 10, 8 + i * 5, 690, 8 + i * 5, '#1b100e55', 1.3)
        return
      }
      if (custom) box(g, 26, 31, 648, 96, m.foil ? '#0e0914a6' : '#fff8def0')
      if (!S.blank) paintFaceOverlay(g, S, c)
    })
    path(g, p, null, '#1f130c78', 1.5)
  }, S.d)
}
function paintFaceOverlay(g, S, c) {
  let m = S.m,
    l = S.labels
  let has = S.emblem !== 'none' || S.images.emblem
  if (has) {
    guilloche(g, 350, 85, 58, c)
    badge(g, S.emblem, S.images.emblem, 350, 85, 40, c)
  }
  for (let side of [-1, 1]) {
    let x = 350 + side * 186
    for (let k of [-1, 1]) {
      line(g, x - 94, 83 + 29 * k, x + 94, 83 + 29 * k, c, 1)
      oval(g, x, 83 + 29 * k, 4, 2.5, c)
    }
    type(g, side < 0 ? l.header : l.seal, x, 85, 25, c, 202, m.modern ? sans : song, 700)
  }
  if (!has) for (let j = -1; j <= 1; j++) at(g, 350 + j * 21, 83, PI / 4, () => box(g, -4, -4, 8, 8, c))
}
function paintFrontOverlay(g, S, c) {
  let m = S.m,
    l = S.labels,
    [title, no] = S.fields
  if (l.subtitle) type(g, l.subtitle, 350, 269, 17, c, 455, mono, 600)
  if (title) {
    let z = 52,
      ff = m.modern ? sans : song,
      a
    do {
      a = wrap(g, title, 478, `700 ${z}px ${ff}`)
      if (a.length <= 2) break
      z -= 3
    } while (z > 31)
    if (a.length > 2) a = [a[0], a[1] + '…']
    a.forEach((v, i) =>
      type(g, v, 350, (l.subtitle ? 342 : 327) + (i - (a.length - 1) / 2) * (z + 5), z, c, 483, ff, 700),
    )
  }
  if (no) {
    type(g, no, 69, 478, 25, c, 348, mono, 600, 'left')
    line(g, 69, 498, 410, 498, c, 1.1)
  }
  stamp(g, l.stamp, 542, 477, m)
}
function frontPlate(S) {
  return plate(700, 550, (g) => {
    let m = S.m,
      l = S.labels,
      c = foil(g, m, 700, 550),
      [title, no] = S.fields
    let p = new Path2D('M0 0H270Q286 0 298 12Q350 60 402 12Q414 0 430 0H700V540Q700 550 690 550H10Q0 550 0 540Z')
    clip(g, p, () => {
      let custom = stock(g, S, 700, 550)
      path(g, p, null, '#261208a0', 5)
      path(g, p, null, '#fffadecc', 2)
      for (let j of [-1, 1])
        at(
          g,
          j === 1 ? 0 : 700,
          0,
          0,
          () => {
            box(
              g,
              4,
              0,
              26,
              550,
              grad(g, 4, 0, 30, 0, '#14090540', '#ffffff0c', '#250e0024', '#fffce92e', '#170d0b00'),
            )
            line(g, 21, 0, 21, 550, '#23110855', 1.2)
            line(g, 23, 0, 23, 550, '#fff4cf55', 1)
          },
          j,
          1,
        )
      box(g, 0, 522, 700, 28, grad(g, 0, 522, 0, 550, '#240f0400', '#ffe8bf22', '#200b0638'))
      if (custom) box(g, 53, 225, 594, 282, m.foil ? '#0c101ad9' : '#fff1d5de')
      // 细线铭框、角花、活字与验讫戳。
      alpha(g, 0.84, () => {
        frame(g, 58, 231, 584, 205, c, 2)
        frame(g, 64, 237, 572, 193, c, 1)
        for (let x of [64, 636])
          for (let y of [237, 430])
            at(
              g,
              x,
              y,
              0,
              () => {
                path(g, 'M0 33Q29 30 33 0M0 22Q19 21 22 0M8 9L12 5L16 9L12 13Z', null, c, 1.4)
                oval(g, 0, 0, 3, 3, c)
              },
              x === 64 ? 1 : -1,
              y === 237 ? 1 : -1,
            )
      })
      for (let s of [-1, 1]) {
        line(g, 350 + s * 20, 406, 350 + s * 120, 406, c)
        oval(g, 350 + s * 14, 406, 2, 2, c)
      }
      at(g, 350, 406, PI / 4, () => box(g, -4, -4, 8, 8, c))
      if (!S.blank) paintFrontOverlay(g, S, c)
    })
  }, S.d)
}
function pagePlate(S, index) {
  let m = S.m,
    l = S.labels,
    page = S.pages[index]
  return plate(640, 640, (g) => {
    stock(g, S, 640, 640, true)
    let ink = m.modern ? '#152f40' : '#302a21'
    frame(g, 23, 22, 594, 596, '#614e342d')
    line(g, 42, 82, 598, 82, ink, 1.6)
    line(g, 42, 86, 598, 86, ink, 0.65)
    badge(g, S.emblem, S.images.emblem, 68, 54, 21, ink)
    type(g, l.header, S.images.emblem || S.emblem !== 'none' ? 103 : 50, 55, 23, ink, 325, song, 700, 'left')
    type(g, l.stamp, 584, 54, 21, m.red, 134, song, 600, 'right')
    for (let v of page.lines) {
      let y = v.y
      if (v.kind === 'body') line(g, 51, y + 21, 589, y + 21, '#5644232a')
      if (v.kind === 'note') {
        line(g, 47, y - 15, 47, y + 14, m.red, 2.5)
      }
      type(g, v.t, 58, y + 1, v.z, v.kind === 'note' ? m.red : ink, 529, v.font, v.weight, 'left')
    }
    line(g, 42, 584, 598, 584, '#5236186b')
    type(g, l.subtitle, 47, 601, 14, ink, 355, mono, 500, 'left')
    type(g, `${index + 1}  /  ${S.pages.length}`, 590, 602, 18, ink, 135, mono, 600, 'right')
    // 装订压痕、旧纸折光与薄页毛边。
    box(g, 0, 0, 640, 640, grad(g, 0, 0, 640, 0, '#4d311427', '#fffdf400', '#fff7c900', '#482a1214'))
    if (!m.modern) {
      box(g, 0, 311, 640, 21, grad(g, 0, 311, 0, 332, '#57351700', '#5938190e', '#fffdf52b', '#57351700'))
      line(g, 0, 321, 640, 320, '#7e5d3b15')
    }
  }, S.d)
}
function stripPlate(d = 1.2) {
  return plate(556, 40, (g) => {
    let r = random(74)
    box(g, 0, 1, 556, 38, grad(g, 0, 0, 0, 40, '#44423d', '#1b1c1b', '#222120', '#161614'))
    for (let i = 0; i < 1800; i++) {
      let x = r() * 556,
        y = r() * 40
      line(g, x, y, x + 2 + r() * 19, y + 0.3, r() < 0.5 ? '#ffffff0c' : '#0000001a', r() * 1.5)
    }
    for (let i = 0; i < 556; i += 2) {
      box(g, i, 0, 2, r() * 2, '#191a1a')
      box(g, i, 38, 2, r() * 2, '#18181b')
    }
    line(g, 1, 2, 555, 2, '#fff9cf45')
    for (let i = 0; i < 3; i++) line(g, 10 + 5 * i, 13, 10 + 5 * i, 27, '#faf2dc9a', 1.4)
  }, d)
}
export function preparePlates({ fields, skin, state, plateScale, blank = false }) {
  const S = {
    fields, d: plateScale || 1.2, m: materials[preset(skin.preset)], labels: { ...defaults, ...skin.labels },
    emblem: badges.includes(skin.emblem) ? skin.emblem : 'compass', images: {}, blank
  }
  const opened = !blank && Number(state?.step) > 0
  build(S, opened)
  if (opened) {
    const index = clamp(Math.floor(Number(state?.page) || 0), 0, S.pages.length - 1)
    S.page = pagePlate(S, index)
    S.index = index
  }
  return S
}
function ensureInside(S, index = 0) {
  if (!S.under) S.under = flapPlate(S, true)
  if (!S.tape) S.tape = stripPlate(S.d)
  if (!S.rim) {
    S.rim = plate(
      640,
      640,
      (g) => {
        box(g, 0, 0, 640, 640, S.m.sheet)
        frame(g, 1, 1, 638, 638, '#684e32a6', 2)
        for (let i = 2; i < 7; i++) line(g, 0, i, 640, i, i % 2 ? '#9c806533' : '#ffffff58')
      },
      0.75,
    )
  }
  if (!S.page) {
    S.page = pagePlate(S, clamp(index, 0, S.pages.length - 1))
    S.index = index
  }
}
function build(S, includeInside = false) {
  Object.assign(S, layout(S))
  S.back = plate(700, 668, (g) => {
    stock(g, S, 700, 668, false, true)
    box(g, 0, 0, 700, 152, grad(g, 0, 0, 0, 152, '#1307025e', '#00000009', '#25100688'))
  }, S.d)
  S.front = frontPlate(S)
  S.face = flapPlate(S, false)
  if (includeInside) ensureInside(S, 0)
}
function discard(S) {
  for (let k of ['back', 'front', 'face', 'under', 'tape', 'rim', 'page']) {
    free(S[k])
    S[k] = null
  }
  S.images = {}
  S.pages = null
}
// 四、物理引擎。沿母线积分弯曲纸带，再按深度投影；宽度随离面高度连续改变。
function ribbon(g, front, back, rows, x, w, h, shine, skew = 0) {
  for (let j = 1; j < rows.length; j++) {
    let a = rows[j - 1],
      b = rows[j],
      dy = b.y - a.y
    if (abs(dy) < 0.035) continue
    let c = dy > 0 ? front : back,
      k = (a.k + b.k) / 2,
      L = w * k,
      u = x - L / 2 + (a.x + b.x) / 2,
      sy = a.t * c.height,
      sh = min(c.height - sy, (b.t - a.t) * c.height + 0.45)
    g.save()
    g.translate(u, a.y)
    g.transform(1, skew, (b.x - a.x) / dy, 1, 0, 0)
    if (dy < 0) g.scale(1, -1)
    let d = abs(dy) + 0.62
    g.drawImage(c, 0, sy, c.width, sh, 0, 0, L, d)
    // 用源图的透明度限制光带；封舌斜边由离屏裁片本身保留。
    if (front === back) {
      let lum = clamp(0.55 * sin(a.a) + 0.22 * sin(a.a * 2), -0.42, 0.56)
      box(g, 0, 0, L, d, lum < 0 ? `rgba(40,19,5,${-lum * 0.48})` : `rgba(255,252,228,${lum * shine})`)
    }
    g.restore()
  }
}
function flapRows(f, Y, m, bias) {
  let rows = [],
    y = 0,
    z = 0,
    N = 72
  for (let i = 0; i <= N; i++) {
    let t = i / N,
      a = PI * f + sin(PI * f) * (t - 0.5) * 1.68 * m.bend
    if (i) {
      let q = a - (sin(PI * f) * 0.84 * m.bend) / N
      y += (cos(q) * 240) / N
      z += (sin(q) * 240) / N
    }
    let k = 1 / (1 - z / 1840)
    rows.push({ x: bias * z * 0.115, y: Y + (y - z * 0.15) * k, k, t, a, z })
  }
  return rows
}
function sheetRows(Y, p, m, bias, v) {
  let rows = [],
    top = mix(Y - 544 * p + 12, 64, p),
    k = 1 + 0.14 * smooth(0.83, 1, p),
    wave = sin(PI * p),
    N = 72
  for (let i = 0; i <= N; i++) {
    let t = i / N,
      z = wave * (30 + 62 * sin(PI * t) + v * 15 * sin(2 * PI * t)) * m.bend,
      a = wave * (0.55 * cos(t * PI) + v * 0.18 * cos(T * t))
    rows.push({
      t,
      x: wave * (bias * 24 * (1 - t) + 5 * sin(t * PI)),
      y: top + 640 * k * t - z * 0.24,
      k: k * (1 + z / 3000),
      a,
      z,
    })
  }
  return rows
}
// 两种锁具共用一个解锁量。金属反射分多道倒角；绕线沿滑脱的切点释放有效长度。
function stud(g, x, y, m, r, studOnly = false) {
  at(
    g,
    x,
    y,
    0,
    () => {
      let brass = grad(g, -26, -24, 26, 26, '#45311e', m.metal, '#fff6d1', m.metal, '#432918', m.metal)
      if (!studOnly) {
        shadow(g, 6, 5, () => oval(g, 0, 1, 31, 31, '#371f16'))
        oval(g, 0, 0, 30, 30, grad(g, 0, -30, 0, 31, m.cord, '#4c261a', m.cord), '#290d08', 1.7)
        oval(g, 0, -1, 27, 27, null, '#fff5c058', 1.6)
        oval(g, 0, 0, 21, 21, null, '#160e0655', 1.4)
      }
      oval(g, 0, 1, 15, 15, '#2a1810')
      oval(g, 0, -1, 14, 14, brass, '#382312', 1.2)
      oval(g, 0, -1, 10, 10, null, '#fff1bc9e', 1)
      oval(g, 0, -1, 7, 7, '#342519', '#754524', 2)
      oval(g, 1, -2, 4, 4, '#160e0b')
      line(g, -6, 3, -2, 5, '#ffefb2', 1.5)
    },
    r / 31,
  )
}
function latch(g, m, u, f, ax, ay, k, Y, bias, dv) {
  let b = Y + 288,
    fade = 1 - smooth(0.13, 0.52, f)
  if (m.hinged) {
    at(g, 400, b, 0, () => {
      let c = grad(g, -47, -10, 50, 15, '#3c2d20', m.metal, '#fffce0', m.metal, '#3a2918')
      shadow(g, 7, 5, () => path(g, 'M-51 -20L-39 -31H39L51 -20V20L39 31H-39L-51 20Z', c, '#372312', 2))
      frame(g, -41, -22, 82, 44, '#42280f99', 1.5)
      for (let x of [-32, 32]) {
        oval(g, x, 0, 6, 6, c, '#483923')
        line(g, x - 3, 2, x + 3, -2, '#442916', 2)
      }
      oval(g, 0, 0, 18, 18, '#291e15', '#e4cda4', 2)
    })
    if (fade > 0)
      alpha(g, fade, () =>
        at(
          g,
          ax,
          ay,
          -1.55 * u,
          () => {
            let c = grad(g, -19, 0, 19, 0, '#523216', m.metal, '#fff3c6', m.metal, '#55361f', '#eac795')
            shadow(g, 9, 7, () => path(g, 'M-18 0Q0 -28 18 0L19 102Q0 135 -19 102Z', c, '#211a14', 1.4))
            line(g, -11, 19, -11, 91, '#674f34', 2)
            line(g, 12, 19, 12, 91, '#ffffd8', 1.7)
            oval(g, 0, 99, 11, 11, '#433023', '#fff4c5', 1.5)
            for (let i = 0; i < 4; i++) line(g, -8, 72 + i * 4, 8, 72 + i * 4, '#4f331b', 1.4)
            stud(g, 0, 0, m, 32, true)
          },
          k,
        ),
      )
    return
  }
  // 绕线在下盘背后过弧，沿两股切线回到上盘；脱离后端点受重力垂下。
  let tight = 1 - smooth(0.05, 0.85, u),
    freeEnd = 1 - tight,
    anchorX = ax + freeEnd * (57 + bias * 36 + dv * 10),
    anchorY = mix(b, ay + 76 + 18 * cos(f * PI), freeEnd),
    sag = freeEnd * (19 + abs(dv) * 7),
    r = 24 * tight + 4
  let p = new Path2D()
  p.moveTo(ax - 19 * k, ay)
  p.bezierCurveTo(ax - 26, ay + 33 + sag, anchorX - r - 9, anchorY - 24 + sag, anchorX - r, anchorY)
  p.bezierCurveTo(anchorX - r, anchorY + r * 1.55, anchorX + r, anchorY + r * 1.55, anchorX + r, anchorY)
  p.bezierCurveTo(anchorX + r + 14, anchorY - 35 + sag, ax + 28, ay + 33 + sag, ax + 17 * k, ay)
  p.bezierCurveTo(ax + 5, ay - 27, ax - 13, ay - 24, ax - 19 * k, ay)
  p.bezierCurveTo(ax - 12, ay + 38, anchorX + 43, anchorY - 15, anchorX + 55, anchorY + 27 + sag)
  shadow(g, 5 + freeEnd * 6, 5, () => path(g, p, null, '#2c140d', 6.6))
  path(g, p, null, m.cord, 5)
  g.save()
  g.setLineDash([1.3, 3.6])
  path(g, p, null, '#fff0bc80', 3.8)
  g.restore()
  at(g, -1, -1, 0, () => path(g, p, null, '#fffabe63', 1.05))
  stud(g, 400, b, m, 32)
}
function tape(g, S, b, r, v) {
  let x = b.x,
    y = b.y - 1,
    w = b.w,
    h = 40,
    roll = sin(PI * r),
    cx = x + w * r,
    rest = w * (1 - r),
    R = min(20, w * 0.14) * roll
  if (rest > 0.25) {
    shadow(
      g,
      2,
      1,
      () => g.drawImage(S.tape, S.tape.width * r, 0, S.tape.width * (1 - r), S.tape.height, cx, y, rest, h),
      0.6,
    )
    if (r > 0.005) box(g, cx, y + 1, min(12, rest), 38, grad(g, cx, 0, cx + 12, 0, '#050505c0', '#05050500'))
  }
  if (R > 0.05) {
    let lift = roll * (30 + 8 * abs(v)),
      length = min(w * r, 78 * roll)
    g.save()
    g.translate(cx, y)
    let p = new Path2D()
    p.moveTo(0, 1)
    p.bezierCurveTo(-R, -1, -R, -lift, length, -lift)
    p.lineTo(length, h - lift)
    p.bezierCurveTo(-R, h - lift, -R, h, 0, h - 1)
    p.closePath()
    shadow(g, 8, 9, () =>
      path(
        g,
        p,
        grad(g, -R, 0, max(1, length), 0, '#191712', '#c3bca8', '#5b554c', '#383631', '#70695a'),
        '#161412',
        0.8,
      ),
    )
    line(g, length, -lift + 2, length, h - lift - 2, '#eee5cf', 1.5)
    g.restore()
  }
  if (r > 0.995) {
    at(g, x + w + 8, y + 19, 0, () => {
      line(g, -5, 0, 4, 0, '#895840', 2)
      line(g, 0, -4, 4, 0, '#895840', 2)
      line(g, 0, 4, 4, 0, '#895840', 2)
    })
  }
}
function draw(g, S, d, st) {
  let [u, f, p] = d.q.map((n) => clamp(n)),
    m = S.m,
    Y = 122 + 128 * f + 544 * p,
    lip = Y + 118,
    bias = d.bias,
    rows = flapRows(f, Y, m, bias),
    pin = rows[56],
    ax = 400 + pin.x,
    ay = pin.y
  g.clearRect(0, 0, W, H)
  g.save()
  g.lineJoin = g.lineCap = 'round'
  shadow(g, 27, 18, () => g.drawImage(S.back, 50, Y, 700, 668), 8, '#15090361')
  function tongue() {
    let depth = sin(PI * f),
      end = rows[72]
    // 投影随离桌高度伸缩。静止时整版直出，运动时按截线弯曲。
    if (f < 0.0001 || f > 0.9999)
      at(
        g,
        50,
        Y,
        0,
        () => shadow(g, 11, 7, () => g.drawImage(f < 0.5 ? S.face : S.under, 0, 0, 700, 240)),
        1,
        f > 0.5 ? -1 : 1,
      )
    else {
      let k = (end.y - Y) / 240
      at(
        g,
        50 + end.x * 0.5,
        Y + 5 + depth * 17,
        0,
        () => alpha(g, 0.24 - depth * 0.11, () => path(g, flapShape, '#1c0f08')),
        1,
        k || 0.001,
      )
      ribbon(g, S.face, S.under, rows, 400, 700, 240, m.shine)
      // 折角上的移动明暗带只作用于封舌的实际轮廓。
      let mask = new Path2D()
      for (let side of [-1, 1])
        for (let i = 0; i <= 72; i++) {
          let a = rows[side < 0 ? i : 72 - i],
            t = a.t * 240,
            half =
              t < 122
                ? 349
                : t < 151
                  ? 349 - (t - 122) * 0.83
                  : t < 232
                    ? 325 - (t - 151) * 3.26
                    : 61 * sqrt(max(0, (240 - t) / 8))
          mask.lineTo(400 + a.x + side * half * a.k, a.y)
        }
      mask.closePath()
      clip(g, mask, () =>
        alpha(g, depth, () =>
          box(
            g,
            0,
            0,
            W,
            H,
            grad(
              g,
              0,
              Y,
              0,
              Y + (end.y - Y || 0.1),
              '#21100688',
              '#2a15033b',
              `rgba(255,249,201,${m.shine})`,
              '#200e065a',
            ),
          ),
        ),
      )
    }
    if (!m.hinged || f > 0.16)
      at(g, ax, ay, 0, () => stud(g, 0, 0, m, 31, f > 0.52), pin.k, pin.k * max(0.16, abs(cos(pin.a))))
  }
  const openInside = f > 0.0001 || p > 0.0001
  if (openInside) ensureInside(S, st.page)
  if (f > 0.5) tongue()
  // 袋腔与三层错位纸口，抽出时下层纸仍留在袋里；完全闭合时被翻盖完全遮挡，无需分配内页位图。
  if (openInside) {
    for (let i = 0; i < 3; i++) shadow(g, 4, 2, () => g.drawImage(S.rim, 77 + i * 3, Y + 5 + i * 2, 640, 640))
    let a = sheetRows(Y, p, m, bias, d.v[2]),
      top = a[0].y,
      k = a[0].k
    if (p < 0.0001 || p > 0.9999) {
      at(
        g,
        80 - (k - 1) * 320,
        top,
        0,
        () => {
          shadow(g, p ? 21 : 6, p ? 13 : 4, () => g.drawImage(S.page, 0, 0, 640, 640))
          for (let b of S.pages[st.page].masks) tape(g, S, b, d.reveal.get(b.id) || 0, d.tv)
        },
        k,
      )
    } else {
      shadow(g, 14, 9, () => box(g, 85, top + 3, 630, min(637, lip - top), '#21100545'))
      ribbon(g, S.page, S.page, a, 400, 640, 640, 0.42)
      for (let b of S.pages[st.page].masks) {
        let r = a[round((b.y / 640) * 72)]
        at(g, 400 + r.x - 320 * r.k, r.y - b.y * r.k, 0, () => tape(g, S, b, d.reveal.get(b.id) || 0, 0), r.k)
      }
    }
  }
  if (lip < H) {
    box(g, 80, lip - 30, 640, 34, grad(g, 0, lip - 30, 0, lip + 4, '#21110000', '#170b0844'))
    shadow(g, 7, 3, () => g.drawImage(S.front, 50, lip, 700, 550))
  }
  if (f <= 0.5) tongue()
  if (Y + 288 < H + 60 || f > 0.2) latch(g, m, u, f, ax, ay, pin.k, Y, bias, d.v[0])
  g.restore()
}
// 五、挂载与状态机。物理帧只改变临时量；完整操作才提交可序列化快照。
const css = `:host{display:block;min-width:0}*{box-sizing:border-box}.unit{--fg:#3e3528;--dim:#726756;--hair:#82715952;--chip:#86683911;--accent:#863d28;max-width:680px;width:100%;margin:auto;color:var(--fg);font:14px/1.55 system-ui,sans-serif;overflow-wrap:anywhere;touch-action:pan-y}.dark,.quiet{--fg:#ebe3d3;--dim:#b5afa3;--hair:#d7c6a344;--chip:#f9edca0b;--accent:#e6b876;color-scheme:dark}.stage{position:relative;aspect-ratio:5/6;isolation:isolate;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline-offset:-3px}.stage canvas{width:100%;height:100%;display:block;pointer-events:none}.quiet canvas{filter:brightness(.81) saturate(.77)}.quiet{background:#232426;border-radius:10px;padding:0 6px 10px}.stream{background:transparent}.stream .toolbar{border:none}.stream .tip{margin:0}.hot{position:absolute;inset:0;pointer-events:none}.hot button{position:absolute;pointer-events:auto;touch-action:none;border:none;background:transparent;color:transparent;cursor:grab;padding:0;border-radius:6px;-webkit-tap-highlight-color:transparent}.hot button:active{cursor:grabbing}.hot button:focus-visible,.stage:focus-visible{outline:2px solid #b17135;box-shadow:0 0 0 3px #fff4cf}.tip{text-align:center;color:var(--dim);font-size:13px;margin:2px 0 10px;min-height:1.55em;letter-spacing:.035em}.toolbar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:center;padding:10px 0;border-top:1px solid var(--hair)}button{font:inherit;color:inherit}button:not(.hit){border:1px solid var(--hair);background:var(--chip);border-radius:6px;padding:7px 12px;min-height:38px;cursor:pointer}button:not(.hit):hover{border-color:var(--accent)}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.go{font-weight:650;color:var(--accent)}.meter{font:12px/1.5 monospace;color:var(--dim)}.brief{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}article{padding:1em;white-space:pre-wrap;user-select:text;font:17px/1.9 ${song}}article h2{margin:0 0 .45em;line-height:1.45}article small{font:14px/1.6 ${mono}}article aside{border-left:2px solid var(--accent);padding-left:1em;color:var(--accent)}.small .toolbar{gap:4px}.small button:not(.hit){padding:6px 9px;font-size:13px}.small .tip{font-size:12px}`
function el(tag, cls = '', text = '') {
  let e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  const host = el('div'),
    dom = host.attachShadow({ mode: 'open' }),
    unit = el('section', 'unit'),
    mq = matchMedia('(prefers-reduced-motion: reduce)')
  dom.append(el('style', '', css), unit)
  root.append(host)
  unit.lang = 'zh-CN'
  unit.setAttribute('aria-label', '互动档案袋')
  let props = { fields: [], skin: {}, textures: {}, mode: 'book', ...initialProps },
    live = true,
    visible = !('IntersectionObserver' in window),
    ready = false,
    epoch = 0,
    raf = 0,
    last = 0,
    S,
    st,
    d,
    drag,
    stage,
    cv,
    g,
    hot,
    tip,
    bar,
    brief,
    io,
    ro,
    ignoreUntil = 0,
    dirty = true
  const events = new AbortController(),
    listen = (e, n, fn) => e.addEventListener(n, fn, { signal: events.signal })
  const quiet = () => props.reducedMotion === true || mq.matches
  const fields = () => Array.from({ length: 4 }, (_, i) => String(props.fields?.[i] ?? '').trim())
  function normalize(s = {}) {
    s = s || {}
    let valid = (a, N) =>
      Array.isArray(a)
        ? [...new Set(a.filter((n) => Number.isInteger(n) && n >= 0 && n < N))].sort((a, b) => a - b)
        : []
    let step = clamp(Math.trunc(+s.step || 0), 0, 3),
      page = clamp(Math.trunc(+s.page || 0), 0, S.pages.length - 1)
    return {
      step,
      page,
      revealed: valid(s.revealed, S.total),
      visited: valid(s.visited, S.pages.length),
      read: !!s.read,
    }
  }
  function store() {
    return { ...st, revealed: [...st.revealed], visited: [...st.visited] }
  }
  function target(i) {
    return st.step > i ? 1 : 0
  }
  function on(id) {
    return st.revealed.includes(id) ? 1 : 0
  }
  function sync() {
    d = {
      q: [0, 1, 2].map(target),
      v: [0, 0, 0],
      bias: 0,
      tv: 0,
      reveal: new Map(S.pages[st.page].masks.map((b) => [b.id, on(b.id)])),
    }
  }
  function page() {
    free(S.page)
    S.page = pagePlate(S, st.page)
  }
  function resize() {
    if (!live) return
    let w = unit.getBoundingClientRect().width
    unit.classList.toggle('small', w < 420)
    if (!cv || !visible || !ready) return
    wake()
  }
  function resolution(moving) {
    const width = max(1, stage.clientWidth)
    const px = round(moving ? min(580, width * 1.25) : min(1050, width * max(1, window.devicePixelRatio || 1)))
    if (cv.width !== px) {
      cv.width = px
      cv.height = round((px * H) / W)
      g.setTransform(px / W, 0, 0, cv.height / H, 0, 0)
    }
  }
  function wake() {
    if (visible && live && ready && !raf) raf = frames.requestAnimationFrame(frameLoop)
  }
  function frameLoop(now) {
    raf = 0
    if (!visible || !ready || !live) return
    let dt = clamp((now - last) / 1000 || 0.016, 0.006, 0.032)
    last = now
    let moving = false
    function spring(x, v, t, K = 285) {
      if (quiet()) return [t, 0]
      let n = ceil(dt / 0.008),
        h = dt / n
      while (n--) {
        v += ((t - x) * K - 1.82 * sqrt(K) * v) * h
        x += v * h
      }
      if (abs(t - x) < 0.0006 && abs(v) < 0.008) return [t, 0]
      moving = true
      return [x, v]
    }
    // 按锁具、翻盖、抽纸的顺序联动，复原时倒序，避免隔着封舌抽纸。
    for (let i = 0; i < 3; i++) {
      if (drag?.index === i) continue
      let t = target(i)
      if (!quiet()) {
        if (t && i && d.q[i - 1] < 0.92) t = 0
        if (!t && i < 2 && d.q[i + 1] > 0.075) t = 1
      }
      ;[d.q[i], d.v[i]] = spring(d.q[i], d.v[i], t, i === 2 ? 187 : 250)
    }
    if (!drag) {
      ;[d.bias] = spring(d.bias, 0, 0, 450)
      if (abs(d.bias) < 0.003) d.bias = 0
    }
    for (let [id, r] of d.reveal) {
      if (drag?.mask === id) continue
      let a = spring(r, d.rollId === id ? d.tv : 0, on(id), 440)
      d.reveal.set(id, clamp(a[0]))
      if (d.rollId === id) d.tv = a[1]
    }
    resolution(moving || drag)
    draw(g, S, d, st)
    if (moving) wake()
  }
  function mark() {
    if (st.step === 3 && !st.visited.includes(st.page)) st.visited.push(st.page)
    if (st.visited.length === S.pages.length && st.revealed.length === S.total) st.read = true
  }
  function commit(fn, instant = false) {
    if (!ready) return
    let old = JSON.stringify(st),
      prev = st.page
    fn()
    mark()
    if (prev !== st.page) {
      page()
      d.reveal = new Map(S.pages[st.page].masks.map((b) => [b.id, on(b.id)]))
      d.tv = 0
    }
    if (quiet() || instant) sync()
    controls()
    wake()
    if (old !== JSON.stringify(st)) {
      props.state = store()
      props.onStateChange?.(store())
    }
  }
  function mask(id) {
    d.rollId = id
    d.tv = 0
    commit(() => {
      if (on(id)) st.revealed = st.revealed.filter((i) => i !== id)
      else st.revealed.push(id)
    })
  }
  function reset() {
    commit(() => {
      st = { step: 0, page: 0, read: st.read, revealed: [], visited: [] }
    })
  }
  function advance() {
    if (st.step < 3) {
      commit(() => st.step++)
      return
    }
    let b = S.pages[st.page].masks.find((b) => !on(b.id))
    if (b) {
      mask(b.id)
      return
    }
    let j = S.pages.findIndex((p, i) => !st.visited.includes(i) || p.masks.some((b) => !on(b.id)))
    if (j >= 0) commit(() => (st.page = j))
    else reset()
  }
  function act(a) {
    if (!ready || drag) return
    if (a.startsWith('m:')) {
      mask(+a.slice(2))
      return
    }
    switch (a) {
      case 'go':
        advance()
        break
      case 'reset':
        reset()
        break
      case 'back':
        commit(() => (st.step = max(0, st.step - 1)))
        break
      case 'prev':
      case 'next':
        commit(() => (st.page = clamp(st.page + (a === 'next' ? 1 : -1), 0, S.pages.length - 1)))
        break
      case 'again':
        commit(() => {
          st.step = 3
          st.revealed = Array.from({ length: S.total }, (_, i) => i)
          st.visited = S.pages.map((_, i) => i)
        }, true)
        break
      case 'hide':
        commit(() => {
          let ids = S.pages[st.page].masks.map((b) => b.id)
          st.revealed = st.revealed.filter((i) => !ids.includes(i))
        })
        break
    }
  }
  function controls() {
    let focus = dom.activeElement,
      restore = focus?.dataset?.act,
      part = focus?.parentNode === hot ? hot : bar
    hot.replaceChildren()
    bar.replaceChildren()
    let i = st.step,
      m = S.m,
      p = S.pages[st.page],
      n = S.pages.length,
      done = st.revealed.length === S.total && st.visited.length === n,
      hidden = p.masks.filter((b) => !on(b.id))
    function zone(a, label, x, y, w, h) {
      let e = el('button', 'hit')
      e.type = 'button'
      e.dataset.act = a
      e.setAttribute('aria-label', label)
      Object.assign(e.style, {
        left: (x / W) * 100 + '%',
        top: (y / H) * 100 + '%',
        width: (w / W) * 100 + '%',
        height: (h / H) * 100 + '%',
      })
      hot.append(e)
      return e
    }
    function btn(a, label, cls) {
      let e = el('button', cls, label)
      e.type = 'button'
      e.dataset.act = a
      bar.append(e)
    }
    let label = [
      m.hinged ? '拨开金属扣' : '松开绕绳',
      '掀起封舌',
      '抽出内页',
      hidden.length ? '揭开一条' : done ? '收回归档' : '继续查阅',
    ][i]
    if (i === 0) zone('go', label, 318, 263, 181, 215)
    if (i === 1) zone('go', label, 115, 188, 570, 171)
    if (i === 2) zone('go', label, 80, 252, 640, 122)
    if (i === 3) {
      p.masks.forEach((b, j) => {
        let e = zone(
          'm:' + b.id,
          `${on(b.id) ? '复原' : '揭开'}第 ${j + 1} 条遮条`,
          35.2 + 1.14 * b.x,
          64 + 1.14 * (b.y - 3),
          b.w * 1.14,
          50,
        )
        e.setAttribute('aria-pressed', String(!!on(b.id)))
      })
      bar.append(el('span', 'meter', `${st.page + 1} / ${n}`))
      if (st.page) btn('prev', '上页')
      if (st.page < n - 1) btn('next', '下页')
    }
    btn('go', label, 'go')
    if (i === 0 && st.read) btn('again', '已读重开')
    if (i === 3 && p.masks.some((b) => on(b.id))) btn('hide', '重遮本页')
    if (i > 0) btn('back', i === 3 ? '放回' : '上一步')
    if (i && !(i === 3 && done)) btn('reset', '复原')
    tip.textContent = [
      (st.read ? '已读 · ' : '') + (m.hinged ? '向右拨开搭扣，或轻点金属扣' : '向右牵松绕绳，或轻点绳结'),
      '沿封舌向上掀开，或轻点封舌',
      '捏住露出的纸沿向上抽，或轻点内页',
      done
        ? '查阅完成 · 可点原行重遮，或收回归档'
        : hidden.length
          ? '向右揭开黑条，向左复原 · 轻点也可切换'
          : '本页已展开 · 可继续查阅',
    ][i]
    brief.textContent =
      i === 3
        ? p.lines.map((l) => (l.mask && !on(l.mask.id) ? '［遮盖］' : l.t)).join('\n')
        : S.fields.slice(0, 2).filter(Boolean).join('，')
    stage.setAttribute(
      'aria-label',
      `${S.fields[0] || '档案袋'}。${tip.textContent}。回车或空格继续，方向键操作，退出键复原。`,
    )
    if (restore) {
      let next = [...part.children].find((b) => b.dataset.act === restore)
      ;(next || stage).focus({ preventScroll: true })
    }
  }
  function release() {
    if (!drag) return
    let { e, id } = drag
    drag = null
    if (e.hasPointerCapture(id)) e.releasePointerCapture(id)
  }
  function cancel() {
    if (!drag) return
    release()
    ignoreUntil = performance.now() + 380
    wake()
  }
  function down(e) {
    let b = e.target.closest('.hit')
    if (!b || !ready || drag || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    stage.focus({ preventScroll: true })
    b.setPointerCapture(e.pointerId)
    let a = b.dataset.act,
      id = a === 'go' ? null : +a.slice(2),
      index = id === null ? st.step : -1
    sync()
    drag = {
      e: b,
      id: e.pointerId,
      index,
      mask: id,
      a,
      x: e.clientX,
      y: e.clientY,
      start: id === null ? 0 : on(id),
      q: 0,
      moved: false,
      time: e.timeStamp,
      vel: 0,
      scale: W / max(1, stage.getBoundingClientRect().width),
      width: id === null ? 0 : S.pages[st.page].masks.find((v) => v.id === id).w,
    }
    drag.q = drag.start
    d.rollId = id
    wake()
  }
  function move(e) {
    let h = drag
    if (!h || e.pointerId !== h.id) return
    let dx = (e.clientX - h.x) * h.scale,
      dy = (e.clientY - h.y) * h.scale
    if (!h.moved && hypot(dx, dy) < 6 * h.scale) return
    h.moved = true
    let delta =
        h.index === 0
          ? max(dx, -dy * 0.62) / 145
          : h.index === 1
            ? -dy / 175
            : h.index === 2
              ? -dy / 235
              : dx / max(95, h.width * 0.86),
      q = clamp(h.start + delta)
    h.vel = clamp(((q - h.q) * 1000) / max(8, e.timeStamp - h.time), -3, 3)
    h.q = q
    h.time = e.timeStamp
    if (!quiet()) {
      d.bias = clamp(dx / 250, -1, 1)
      if (h.index >= 0) {
        d.q[h.index] = q
        d.v[h.index] = h.vel
      } else {
        d.reveal.set(h.mask, q)
        d.tv = h.vel
      }
      wake()
    }
  }
  function up(e) {
    if (!drag || drag.id !== e.pointerId) return
    move(e)
    let h = drag
    release()
    ignoreUntil = performance.now() + 450
    let go = !h.moved || abs(h.q - h.start) > 0.4
    if (go) act(h.a)
    else wake()
  }
  function keys(e) {
    if (!ready || e.altKey || e.ctrlKey || e.metaKey) return
    let k = e.key
    if (k === 'Escape') {
      e.preventDefault()
      cancel()
      reset()
      return
    }
    if (drag) return
    let a = e.target.dataset.act
    if ((k === 'Enter' || k === ' ') && !a) {
      e.preventDefault()
      if (!e.repeat) act('go')
      return
    }
    if (!k.startsWith('Arrow')) return
    e.preventDefault()
    if (e.repeat) return
    if (a?.startsWith('m:') && (k === 'ArrowRight' || k === 'ArrowLeft')) {
      if (!!on(+a.slice(2)) === (k === 'ArrowLeft')) act(a)
      return
    }
    if (st.step === 3 && k === 'ArrowLeft' && st.page > 0) act('prev')
    else if (st.step === 3 && k === 'ArrowRight' && st.page + 1 < S.pages.length) act('next')
    else act(k === 'ArrowUp' || k === 'ArrowRight' ? 'go' : 'back')
  }
  listen(unit, 'pointerdown', down)
  listen(unit, 'pointermove', move)
  listen(unit, 'pointerup', up)
  listen(unit, 'pointercancel', cancel)
  listen(unit, 'lostpointercapture', (e) => {
    if (drag?.id === e.pointerId) cancel()
  })
  listen(unit, 'keydown', keys)
  listen(unit, 'click', (e) => {
    let b = e.target.closest('button')
    if (b && !(b.classList.contains('hit') && e.detail && performance.now() < ignoreUntil)) act(b.dataset.act)
  })
  listen(window, 'blur', cancel)
  listen(mq, 'change', () => {
    if (ready) {
      cancel()
      sync()
      wake()
    }
  })
  function style() {
    unit.className =
      'unit ' + (['quiet', 'stream'].includes(props.mode) ? props.mode : 'book') + (props.dark ? ' dark' : '')
    resize()
  }
  function drop() {
    epoch++
    dirty = true
    ready = false
    release()
    frames.cancelAnimationFrame(raf)
    raf = 0
    if (S) discard(S)
    S = null
    free(cv)
    cv = g = stage = hot = tip = bar = brief = d = null
    unit.replaceChildren()
  }
  function plain() {
    let a = el('article')
    fields().forEach((t, i) => {
      if (!t) return
      let b = el(['h2', 'small', 'p', 'aside'][i], '', t)
      b.setAttribute('aria-label', ['标题', '编号', '正文', '批注'][i])
      a.append(b)
    })
    unit.replaceChildren(a)
  }
  function init() {
    if (!dirty || !visible || !live || props.plain) return
    dirty = false
    let token = ++epoch,
      sk = props.skin || {},
      em = badges.includes(sk.emblem) ? sk.emblem : 'compass'
    S = {
      fields: fields(),
      d: props.plateScale || 1.2,
      m: materials[preset(sk.preset)],
      labels: { ...defaults, ...sk.labels },
      emblem: em,
      images: {},
    }
    stage = el('div', 'stage')
    stage.tabIndex = 0
    stage.setAttribute('role', 'group')
    cv = canvas(1, 1)
    cv.setAttribute('aria-hidden', 'true')
    g = cv.getContext('2d')
    hot = el('div', 'hot')
    stage.append(cv, hot)
    tip = el('div', 'tip')
    tip.setAttribute('role', 'status')
    bar = el('div', 'toolbar')
    bar.setAttribute('role', 'group')
    bar.setAttribute('aria-label', '档案操作')
    brief = el('div', 'brief')
    brief.id = 'content'
    stage.setAttribute('aria-describedby', 'content')
    unit.replaceChildren(stage, tip, bar, brief)
    if (props.prepared) {
      if (props.prepared.pages) {
        S = props.prepared
      } else {
        Object.assign(S, layout(S))
        S.back = props.prepared.back
        S.front = plate(700, 550, (g) => {
          g.drawImage(props.prepared.front, 0, 0, 700, 550)
          paintFrontOverlay(g, S, foil(g, S.m, 700, 550))
        }, S.d)
        S.face = plate(700, 172, (g) => {
          g.drawImage(props.prepared.face, 0, 0, 700, 172)
          paintFaceOverlay(g, S, foil(g, S.m, 700, 172))
        }, S.d)
        if (Number(props.state?.step) > 0) ensureInside(S, 0)
      }
      props.prepared = null
    } else build(S, Number(props.state?.step) > 0)
    st = normalize(props.state)
    if (st.step === 3) mark()
    if (st.step > 0 && (!S.page || S.index !== st.page)) page()
    sync()
    ready = true
    controls()
    resize()
    for (let key of ['cover', 'paper', 'emblem'])
      if (props.textures?.[key])
        decode(props.textures[key]).then((img) => {
          if (!img || !live || token !== epoch || !ready) return
          let images = { ...S.images, [key]: img }
          if (!visible) {
            dirty = true
            return
          }
          if (key === 'paper' || key === 'emblem') {
            S.images = images
            if (S.page) page()
          }
          if (key !== 'paper') {
            S.images = images
            const hadUnder = !!S.under
            for (let k of ['face', 'under', 'front', 'back']) free(S[k])
            S.face = flapPlate(S, false)
            S.under = hadUnder ? flapPlate(S, true) : null
            S.front = frontPlate(S)
            S.back = plate(700, 668, (g) => {
              stock(g, S, 700, 668, false, true)
              box(g, 0, 0, 700, 152, grad(g, 0, 0, 0, 152, '#1307025e', '#00000009', '#25100688'))
            }, S.d)
          }
          wake()
        })
  }
  function update(next = {}) {
    if (!live) return
    let own = (k) => Object.prototype.hasOwnProperty.call(next, k),
      was = props.plain,
      before = fields(),
      snapshot = ready ? store() : props.state
    props = { ...props, ...next }
    let changed = own('fields') && JSON.stringify(before) !== JSON.stringify(fields())
    if (!own('state')) props.state = changed ? {} : snapshot
    if (props.plain) {
      drop()
      plain()
      style()
      return
    }
    if (was || changed || own('skin') || own('textures') || !ready) {
      drop()
      unit.append(el('div', 'stage'))
      init()
    } else if (own('state')) {
      cancel()
      st = normalize(next.state)
      if (st.step === 3) mark()
      page()
      sync()
      controls()
      wake()
    } else if (own('reducedMotion')) {
      cancel()
      sync()
      wake()
    }
    style()
  }
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(resize)
    ro.observe(unit)
  } else listen(window, 'resize', resize)
  if (!visible) {
    io = new IntersectionObserver(
      (entries) => {
        if (!live) return
        visible = entries[entries.length - 1].isIntersecting
        if (visible) {
          if (dirty && ready) {
            props.state = store()
            drop()
          }
          init()
          resize()
        } else {
          cancel()
          frames.cancelAnimationFrame(raf)
          raf = 0
        }
      },
      { rootMargin: '80px' },
    )
    io.observe(host)
  }
  update({})
  return {
    update,
    dispose() {
      if (!live) return
      live = false
      io?.disconnect()
      ro?.disconnect()
      events.abort()
      drop()
      host.remove()
      props = {}
      st = null
    },
  }
}
