// universal-smartphone-chat.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

// 一、文字协议与状态层。fields 不含触发词。step 0 熄屏、1 锁屏、2 阅读；scroll 是从旧到新的归一化位置。
const { min, max, round, ceil, floor, cos, sin, PI, exp, abs, hypot } = Math,
  TAU = 2 * PI
const clamp = (x, a = 0, b = 1) => max(a, min(b, x)),
  mix = (a, b, t) => a + (b - a) * t,
  ease = (t) => t * t * (3 - 2 * t)
const keys = ['body', 'screen', 'emblem'],
  emblems = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
// 材质：壳体三色 / 屏幕暗中亮 / 对话纸色、墨、次墨、收信、发信、发信墨 / 外圆角、菲涅耳系数。
const materials = {
  titanium: [
    '拉丝钛',
    ['#4f4841', '#bfb3a1', '#fff6e3'],
    ['#111b2d', '#236581', '#b8f7e8'],
    ['#e9eff2', '#142c3c', '#466375', '#ffffff', '#155a70', '#fcffff'],
    46,
    0.88,
  ],
  graphite: [
    '深色磨砂',
    ['#11141b', '#363b45', '#898f9b'],
    ['#100f20', '#493867', '#ddb7fe'],
    ['#171722', '#f5f3fc', '#b6b3cd', '#292937', '#655290', '#ffffff'],
    42,
    0.34,
  ],
  ceramic: [
    '陶瓷',
    ['#858788', '#eeeae0', '#ffffff'],
    ['#382333', '#b65d62', '#ffe1a4'],
    ['#f7eee8', '#48272b', '#845554', '#fffdf8', '#903e49', '#ffffff'],
    49,
    1,
  ],
  frost: [
    '透明半哑光',
    ['#375c60', '#8fc5c0', '#ebffff'],
    ['#061f26', '#187064', '#c7f8a2'],
    ['#e2f1ea', '#103b36', '#3d6a60', '#fafffa', '#166457', '#ffffff'],
    45,
    0.57,
  ],
  retro: [
    '复古塑料',
    ['#5b3328', '#ce623c', '#ffc67a'],
    ['#261a25', '#924732', '#ffcb70'],
    ['#f7edda', '#412c25', '#79513c', '#fffaf0', '#92391d', '#fffbe6'],
    39,
    0.45,
  ],
}
function skinOf(o = {}) {
  const key = Object.keys(materials).find((k) => k === o.preset || materials[k][0] === o.preset) || 'titanium'
  const [name, metal, sky, ui, r, shine] = materials[key]
  return {
    key,
    name,
    metal,
    sky,
    ui,
    r,
    shine,
    emblem: emblems.includes(o.emblem) ? o.emblem : 'compass',
    labels: { header: '消息', stamp: '通知', seal: '上滑解锁', ...o.labels },
  }
}
function parseSmartphoneChat(mark) {
  const a = String(mark ?? '')
    .trim()
    .replace(/^【/, '')
    .replace(/】$/, '')
    .split(/[|｜]/)
    .map((v) => v.trim())
  if (a[0] === '手机') a.shift()
  const fields = [],
    skin = { labels: {} },
    map = { 抬头: 'header', 印章: 'stamp', 封条: 'seal' }
  for (const v of a) {
    const m = v.match(/^(风格|徽章|抬头|印章|封条)\s*[=＝]\s*([\s\S]*)$/)
    if (!m) fields.push(v)
    else {
      const k = m[1],
        val = m[2].trim()
      if (k === '风格') skin.preset = val
      else if (k === '徽章') skin.emblem = val
      else skin.labels[map[k]] = val
    }
  }
  return { fields: [fields[0] || '', fields[1] || '', fields[2] || '', fields.slice(3).join('｜')], skin }
}
function normal(q = {}) {
  const step = [0, 1, 2].includes(q.step) ? q.step : 1
  return { step, read: step === 2 || !!q.read, scroll: Number.isFinite(q.scroll) ? clamp(q.scroll) : 1 }
}
function messages(raw, contact) {
  const list = []
  for (const src of raw.split(/[\n;；]+/)) {
    let s = src.trim(),
      time = '',
      name = ''
    if (!s) continue
    function stamp() {
      const m = s.match(
        /^(?:\[|【|\()?((?:\d{1,2}[-/.月]\d{1,2}日?\s+)?\d{1,2}[:：]\d{2}(?:[:：]\d{2})?)(?:\]|】|\)|\s+|$)\s*/,
      )
      if (m) {
        time = m[1]
        s = s.slice(m[0].length)
      }
    }
    stamp()
    const a = s.match(/^([^:：]{1,40})[:：](?!\/\/)(.*)$/u)
    if (a) {
      name = a[1].trim()
      s = a[2].trim()
      if (!time) stamp()
    }
    if (!s) {
      s = src.trim()
      name = ''
      time = ''
    }
    list.push({ name, time, s })
  }
  const self = /^(我|自己|本人|我方|自己这边|me|self|you|user)$/i
  const explicit = list.some((m) => self.test(m.name)),
    names = [...new Set(list.map((m) => m.name).filter(Boolean))]
  const other = names.includes(contact) ? contact : names[0]
  for (const m of list)
    m.mine = self.test(m.name) || (!explicit && names.length === 2 && !!m.name && m.name !== other)
  return list
}
function model(f, s) {
  const [contact, when, raw, note] = f,
    ms = messages(raw, contact),
    tm = when.match(/\d{1,2}[:：]\d{2}(?:[:：]\d{2})?/)
  const clock = tm ? tm[0] : when || '—',
    date = tm ? when.replace(tm[0], '').trim() : ''
  const cards = []
  for (let i = ms.length - 1; i >= 0 && cards.length < 2; i--) if (!ms[i].mine) cards.push(i)
  if (!cards.length && ms.length) cards.push(ms.length - 1)
  return { contact, when, raw, note, ms, clock, date, cards, s }
}
const segmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
function glyphs(t) {
  return segmenter ? Array.from(segmenter.segment(t), (a) => a.segment) : Array.from(t)
}
function wrap(g, t, w) {
  let out = []
  for (const p of t.split('\n')) {
    const a = glyphs(p)
    let i = 0
    while (i < a.length) {
      let j = i,
        word = i
      while (j < a.length) {
        if (j > i && g.measureText(a.slice(i, j + 1).join('')).width > w) break
        if (!/[A-Za-z0-9_]/.test(a[j])) word = j + 1
        j++
      }
      if (j < a.length) {
        if (word > i && /[a-z0-9_]/i.test(a[j])) j = word
        while (
          j > i + 1 &&
          (/[（“《【「(\[‘〈]$/.test(a[j - 1]) || /^[，。！？；：、）》”】」,.!?:;)\]’〉]/.test(a[j]))
        )
          j--
      }
      out.push(a.slice(i, j).join(''))
      i = j
    }
  }
  return out
}
// 二、离屏表面层。全部尺寸用机身逻辑单位；只在视窗内制版消息，不分配整条长记录的画布。
const W = 444,
  H = 822,
  BW = 360,
  BH = 740,
  SX = 14,
  SY = 16,
  SW = 332,
  SH = 708,
  TOP = 108,
  VH = 549
const family = 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif'
function canvas(w, h, d = 1) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  c.width = ceil(w * d)
  c.height = ceil(h * d)
  return c
}
function release(c) {
  if (c) {
    c.width = 0
    c.height = 0
  }
}
function local(g, fn) {
  g.save()
  try {
    fn()
  } finally {
    g.restore()
  }
}
function stopsOf(f, a) {
  if (a.length < 2) throw Error('渐变缺少色标')
  a.forEach((c, i) => f.addColorStop(i / (a.length - 1), c))
  return f
}
function lin(g, x, y, X, Y, ...a) {
  return stopsOf(g.createLinearGradient(x, y, X, Y), a)
}
function glow(g, x, y, r, ...a) {
  return stopsOf(g.createRadialGradient(x, y, 0, x, y, r), a)
}
function rr(g, x, y, w, h, r) {
  r = min(w / 2, h / 2, r)
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}
function rect(g, x, y, w, h, c, r = 0) {
  g.fillStyle = c
  if (!r) g.fillRect(x, y, w, h)
  else {
    rr(g, x, y, w, h, r)
    g.fill()
  }
}
function edge(g, x, y, w, h, r, c, d = 1) {
  rr(g, x, y, w, h, r)
  g.strokeStyle = c
  g.lineWidth = d
  g.stroke()
}
function dot(g, x, y, r, c) {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  g.fillStyle = c
  g.fill()
}
function line(g, x, y, X, Y, c, d = 1) {
  g.strokeStyle = c
  g.lineWidth = d
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(X, Y)
  g.stroke()
}
function font(px, b = 500) {
  return b + ' ' + px + 'px ' + family
}
function fit(g, t, w) {
  t = String(t ?? '').replace(/\s+/g, ' ')
  if (t.length <= 160 && g.measureText(t).width <= w) return t
  const a = glyphs(t.slice(0, 160))
  while (a.length && g.measureText(a.join('') + '…').width > w) a.pop()
  return a.join('') + '…'
}
function text(g, t, x, y, px, c, w = 300, align = 'left', b = 500, full = false) {
  if (t == null || t === '') return
  g.font = font(px, b)
  g.fillStyle = c
  g.textAlign = align
  g.textBaseline = 'middle'
  g.fillText(full ? String(t) : fit(g, t, w), x, y, w)
}
function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
// 公共纹理仅每种生成一次；上传资源不驻留全局，不关闭或撤销宿主传入的对象。
const tiles = new Map()
function grain(k) {
  if (tiles.has(k)) return tiles.get(k)
  const c = canvas(192, 192),
    g = c.getContext('2d'),
    r = rng(258 + k.length * 211)
  const metal = k === 'titanium',
    rough = k === 'graphite',
    milky = k === 'frost',
    plastic = k === 'retro'
  for (let i = 0; i < (metal ? 3300 : 10700); i++) {
    let x = r() * 192,
      y = r() * 192
    g.globalAlpha = r() * (rough ? 0.35 : metal ? 0.19 : plastic ? 0.24 : milky ? 0.15 : 0.075)
    const col = r() > 0.5 ? '#ffffff' : '#101424'
    if (metal) line(g, x, y, x + 4 + r() * 74, y + 0.32, col, 0.28 + r() * 0.68)
    else rect(g, x, y, 0.45 + r() * (rough ? 1.9 : 1), 0.4 + r() * 1.6, col)
  }
  if (plastic)
    for (let i = 0; i < 380; i++) {
      g.globalAlpha = 0.38
      dot(g, r() * 192, r() * 192, 0.4 + r() * 1.5, r() > 0.4 ? '#602718' : '#ffe5aa')
    }
  if (milky)
    for (let y = 0; y < 192; y += 6) {
      g.globalAlpha = 0.23
      line(g, 0, y, 192, y, '#d7fffb', 0.9)
    }
  tiles.set(k, c)
  return c
}
function dust(g, k, w, h, alpha = 1) {
  local(g, () => {
    g.globalAlpha = alpha
    g.scale(0.5, 0.5)
    const pat = g.createPattern(grain(k), 'repeat')
    if (pat) rect(g, 0, 0, w * 2, h * 2, pat)
  })
}
async function decode(src) {
  try {
    let im = src
    if (!im) return null
    if (typeof src === 'string') {
      if (!isLocalImageUrl(src)) return null
      im = new Image()
      im.src = src
    } else if (typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap)
      return im.width && im.height ? im : null
    else if (!(im instanceof HTMLImageElement)) return null
    if (!im.complete || !im.naturalWidth) {
      if (im.decode) await im.decode()
      else return null
    }
    return im.naturalWidth ? im : null
  } catch {
    return null
  }
}
function image(g, im, x, y, w, h, contain = false) {
  if (!im) return false
  g.save()
  try {
    const a = im.naturalWidth || im.width,
      b = im.naturalHeight || im.height
    if (!a || !b) return false
    const d = (contain ? min : max)(w / a, h / b)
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
// 徽章库，坐标 ±50；不借用字体图标。
function emblem(g, s, im, x, y, r, col) {
  local(g, () => {
    g.translate(x, y)
    g.scale(r / 50, r / 50)
    if (image(g, im, -50, -50, 100, 100, true)) return
    g.strokeStyle = g.fillStyle = col
    g.lineCap = g.lineJoin = 'round'
    g.lineWidth = 4
    const path = (d, fill = false) => {
      const p = new Path2D(d)
      fill ? g.fill(p) : g.stroke(p)
    }
    const repeat = (n, fn) => {
      for (let i = 0; i < n; i++)
        local(g, () => {
          g.rotate((TAU * i) / n)
          fn(i)
        })
    }
    const ring = (r, d) => {
      g.beginPath()
      g.arc(0, 0, r, 0, TAU)
      g.lineWidth = d
      g.stroke()
    }
    function star(n, R, b) {
      g.beginPath()
      for (let i = 0; i < 2 * n; i++) {
        const t = (i * PI) / n,
          d = i % 2 ? b : R
        g.lineTo(sin(t) * d, -cos(t) * d)
      }
      g.closePath()
      g.fill()
    }
    switch (s.emblem) {
      case 'compass':
        ring(35, 2)
        repeat(24, (i) => line(g, 0, -37, 0, i % 3 ? -40 : -46, col, 2))
        repeat(4, () => {
          path('M0 -47L-9 -8L0 0Z', true)
          path('M0 -47L9 -8L0 0')
        })
        break
      case 'star':
        star(5, 47, 21)
        break
      case 'anchor':
        dot(g, 0, -32, 7, col)
        g.lineWidth = 6
        path('M0 -25V41M-21 -13H21M-40 6Q-33 37 0 41Q33 37 40 6')
        path('M-47 21L-40 0L-24 14ZM47 21L40 0L24 14Z', true)
        break
      case 'wing':
        for (const a of [-1, 1])
          local(g, () => {
            g.scale(a, 1)
            path('M4 24Q8 -18 49 -27Q44 -10 18 -3L43 -9Q34 8 14 10L33 8Q24 24 4 26Z', true)
          })
        dot(g, 0, -12, 7, col)
        break
      case 'crown':
        path('M-43 -25L-20 -6L0 -36L20 -6L43 -25L33 20H-33Z', true)
        line(g, -32, 30, 32, 30, col, 6)
        for (const a of [-1, 0, 1]) dot(g, 43 * a, a ? -31 : -41, 4, col)
        break
      case 'seal':
        ring(36, 3)
        repeat(20, () => line(g, 0, -40, 0, -46, col, 5))
        star(8, 29, 12)
        break
      case 'gear':
        ring(30, 14)
        repeat(12, () => rect(g, -6, -46, 12, 15, col, 1))
        ring(11, 4)
        break
      case 'crest':
        path('M0 -44Q16 -32 38 -31L34 7Q27 32 0 46Q-27 32 -34 7L-38 -31Q-16 -32 0 -44Z')
        path('M-27 -21L0 -32V0H-24ZM0 0H24Q21 19 0 32Z', true)
        break
      case 'none':
        break
    }
  })
}
function avatar(g, v, x, y, r, s) {
  const c = s.ui
  dot(g, x, y, r, c[4])
  const first = glyphs(
    String(v || '')
      .trim()
      .slice(0, 16),
  )[0]
  if (first) text(g, first.toUpperCase(), x, y + 0.2, r * 1.02, c[5], r * 1.55, 'center', 650)
  else {
    dot(g, x, y - r * 0.24, r * 0.25, c[5])
    rect(g, x - r * 0.49, y + r * 0.11, r * 0.98, r * 0.42, c[5], r * 0.2)
  }
}
// 壳体版：阳极高光、车削倒角、分段天线、半透结构、听筒编织网。
function chassis(g, s, tex) {
  const [lo, mid, hi] = s.metal,
    r = s.r,
    k = s.key
  const bevel = lin(g, 0, 0, 360, 740, hi, lo, mid, hi, mid, lo, hi, lo, mid, hi)
  rect(g, 0, 0, 360, 740, lo, r)
  rect(g, 0.65, 0.65, 358.7, 738.7, bevel, r - 0.65)
  edge(g, 1.8, 1.8, 356.4, 736.4, r - 1.8, '#ffffffa6', 0.85)
  local(g, () => {
    rr(g, 2.5, 2.5, 355, 735, r - 2.5)
    g.clip()
    rect(
      g,
      0,
      0,
      360,
      740,
      k === 'graphite' || k === 'retro' ? mid : lin(g, 0, 0, 360, 60, mid, hi, mid, lo, mid, hi, mid),
    )
    if (k === 'frost') {
      for (const x of [4, 349]) {
        rect(g, x, 61, 7, 610, '#22474e94', 3)
        for (let y = 68; y < 668; y += 9) rect(g, x + 1, y, 5, 4, y % 2 ? '#d7fff366' : '#061a2d66', 1)
      }
      for (let x = 65; x < 300; x += 31) rect(g, x, 730, 22, 4, '#14383b77', 1)
      rect(g, 0, 0, 360, 740, '#c0fff534')
    }
    if (k === 'ceramic') {
      rect(g, 0, 0, 360, 740, lin(g, 0, 0, 135, 740, '#ffffff', '#f6f2e8', '#cfcbc3', '#ffffff', '#e9e7e5'))
      edge(g, 4, 4, 352, 732, r - 4, '#ffffffee', 2)
    }
    if (k === 'retro') {
      edge(g, 6, 6, 348, 728, r - 6, '#6d2b1fa8', 1.8)
      for (let y = 353; y < 552; y += 5) for (const x of [3, 352]) line(g, x, y, x + 5, y, '#ffd69eaa', 1.5)
    }
    local(g, () => {
      g.globalAlpha = 0.86
      image(g, tex.body, 0, 0, 360, 740)
    })
    dust(g, k, 360, 740)
    if (k === 'titanium' || k === 'graphite')
      for (const y of [73, 656])
        for (const x of [0, 347]) {
          rect(g, x, y, 13, 3.4, lo)
          line(g, x, y + 3.4, x + 13, y + 3.4, hi, 0.6)
        }
  })
  const inset = k === 'retro' ? 10 : 8
  rect(
    g,
    inset,
    inset,
    360 - inset * 2,
    740 - inset * 2,
    lin(g, 0, 0, 360, 740, '#060810', '#42444a', '#101016', '#020307'),
    r - inset,
  )
  edge(g, inset, inset, 360 - inset * 2, 740 - inset * 2, r - inset, '#040812', 1.4)
  edge(g, inset - 1, inset - 1, 362 - inset * 2, 742 - inset * 2, r - inset + 1, '#ffffff92', 0.8)
  rect(g, 10, 11, 340, 718, '#07090d', r - 10)
  rect(g, 143, 9, 74, 5.3, '#030407', 2.5)
  for (let i = 0; i < 34; i++) {
    const x = 146 + i * 2
    dot(g, x, 10.8, 0.55, '#6d7176')
    dot(g, x + 1, 12.5, 0.55, '#383a41')
  }
  line(g, 148, 14, 212, 14, '#ffffff45', 0.6)
  for (let i = 0; i < 6; i++) dot(g, 269 + i * 5.3, 731.8, 1.45, lo)
  for (const x of [48, 311]) {
    dot(g, x, 730, 2, lo)
    line(g, x - 1.2, 731, x + 1.2, 729, mid, 0.8)
  }
}
// 锁屏桌面：多重透射的绸带曲面、细轮廓与散射光。使用上传图时仍保留文字保护层。
function wallpaper(g, s, tex) {
  const [a, b, c] = s.sky,
    seed = Object.keys(materials).indexOf(s.key),
    rnd = rng(2511 + seed * 31)
  rect(g, 0, 0, SW, SH, lin(g, 28, 25, 319, 691, a, b, a, b))
  rect(g, 0, 0, SW, SH, glow(g, 268, 278, 275, c + 'a0', b + '4a', b + '00'))
  for (let i = 0; i < 6; i++)
    local(g, () => {
      const x = -62 + i * 19,
        y = 167 + i * 53,
        dy = 39 * sin(seed + i * 0.78),
        v = seed * 18
      g.beginPath()
      g.moveTo(x, y + 228)
      g.bezierCurveTo(158, 365 + dy + i * 30, 103 + v, 72 + i * 54, 405, y - 74)
      g.lineTo(405, 756)
      g.lineTo(-88, 756)
      g.closePath()
      g.fillStyle = lin(g, 62, y + 124, 298, y + 20, i % 2 ? b : a, c, b, a)
      g.globalAlpha = 0.64
      g.fill()
      g.globalAlpha = 0.82
      g.strokeStyle = lin(g, 0, y, 320, y + 25, c + '00', '#ffffff', c + '44')
      g.lineWidth = i === 2 ? 2.3 : 1
      g.stroke()
      g.clip()
      rect(g, 0, 0, SW, SH, glow(g, 108, y + 138, 169, c + '77', a + '00'))
      for (let j = 1; j <= 18; j++) {
        g.beginPath()
        g.moveTo(x, y + 228 + j * 1.9)
        g.bezierCurveTo(158, 365 + dy + i * 30 + j * 2, 103 + v, 72 + i * 54 + j * 4, 405, y - 74 + j * 0.8)
        g.lineWidth = 0.42
        g.strokeStyle = j % 3 ? c + '42' : a + '40'
        g.stroke()
      }
    })
  for (let i = 0; i < 125; i++) dot(g, rnd() * SW, rnd() * SH, rnd() * 0.84 + 0.15, '#ffffff59')
  dust(g, 'graphite', SW, SH, 0.21)
  image(g, tex.screen, 0, 0, SW, SH)
  rect(g, 0, 0, SW, SH, lin(g, 0, 0, 0, SH, '#030c1c99', '#02081694', '#04101b1a', '#09132633', '#030915d4'))
}
function status(g, color, label) {
  text(g, label, 25, 23, 13, color, 103, 'left', 670)
  for (let i = 0; i < 4; i++) rect(g, 248 + i * 4.2, 28 - 3 - i * 2.3, 2.7, 3 + i * 2.3, color, 1)
  edge(g, 274, 17, 23, 11.6, 3.4, color, 1.25)
  rect(g, 276.4, 19.3, 15.7, 7, color, 1.6)
  rect(g, 298.6, 20.3, 1.9, 5, color, 0.9)
}
function padlock(g, x, y, c) {
  edge(g, x - 6, y - 11, 12, 15, 6, c, 2.2)
  rect(g, x - 9, y - 4, 18, 14, c, 3)
  dot(g, x, y + 2, 1.7, '#243446')
  line(g, x, y + 2, x, y + 6, '#243446', 1.5)
}
const cardY = (j) => 369 + 104 * j
function lockPlate(g, m, tex, read, fs) {
  const { s, clock, date, ms, cards, contact, note } = m,
    l = s.labels,
    white = '#ffffff'
  padlock(g, 166, 64, white)
  text(g, date || l.header, 166, 102, 18, white, 284, 'center', 520)
  local(g, () => {
    g.shadowColor = '#02061655'
    g.shadowBlur = 9
    let px = clock.length > 6 ? 51 : 77
    g.font = font(px, 340)
    px = clamp((px * 272) / max(1, g.measureText(clock).width), 31, px)
    text(g, clock, 166, 162, px, white, 285, 'center', 340)
  })
  emblem(g, s, tex.emblem, 166, 254, 25, '#ffffffef')
  text(g, l.stamp, 21, 346, 15, white, 176, 'left', 650)
  text(g, read ? '已读' : ms.length ? ms.length + ' 条' : '', 309, 346, 14, white, 105, 'right', 540)
  cards.forEach((idx, j) => {
    const msg = ms[idx],
      y = cardY(j)
    rect(g, 14, y + 3, 304, 94, '#05142b28', 21)
    rect(g, 14, y, 304, 94, lin(g, 14, y, 318, y + 94, '#142535ee', '#111d30d9'), 21)
    edge(g, 14.5, y + 0.5, 303, 93, 20, '#ffffff55', 0.9)
    avatar(g, msg.name || contact, 43, y + 28, 17, s)
    text(g, msg.name || contact || l.header, 69, y + 23, 16, white, 145, 'left', 680)
    text(g, msg.time || clock, 302, y + 23, 13, '#dbebf9', 83, 'right')
    const px = clamp(fs - 1, 15, 18)
    g.font = font(px)
    const lines = wrap(g, msg.s.slice(0, 160), 232)
    text(g, lines[0], 69, y + 48, px, '#f9fcff', 232)
    text(g, lines.slice(1).join('') + (msg.s.length > 160 ? '…' : ''), 69, y + 71, px, '#f9fcff', 232)
    if (!read) dot(g, 42, y + 68, 3.3, s.sky[2])
  })
  if (!cards.length) {
    avatar(g, contact, 166, 421, 26, s)
    text(g, contact || l.header, 166, 476, 19, white, 286, 'center', 620)
  }
  text(g, note, 166, 594, 15, '#f0f6ff', 286, 'center')
  line(g, 158, 637, 166, 630, white, 1.6)
  line(g, 166, 630, 174, 637, white, 1.6)
  text(g, l.seal, 166, 661, 17, white, 278, 'center', 560)
  rect(g, 110, 688, 112, 4.2, white, 2.1)
}
// 对话排版：元信息、每一气泡、末尾备注都可滚到；长文本只缓存分行及几何量。
function layout(g, m, fs) {
  const blocks = [],
    starts = [],
    lh = round(fs * 1.44),
    small = max(14, fs - 3)
  let y = 12
  function block(t, kind, idx = -1) {
    if (!t) return
    const msg = m.ms[idx],
      mine = msg?.mine,
      meta = kind !== 'msg',
      px = meta ? small : fs,
      h = meta ? round(small * 1.48) : lh
    g.font = font(px)
    const rows = wrap(g, t, meta ? 274 : 206)
    let tw = 0
    for (const row of rows) tw = max(tw, g.measureText(row).width)
    const w = meta ? 306 : min(232, max(45, ceil(tw) + 26)),
      x = meta ? 13 : mine ? SW - 13 - w : 51
    const title = msg ? [msg.name || (!mine ? m.contact : ''), msg.time].filter(Boolean).join('   ') : ''
    const top = y
    if (idx >= 0) starts[idx] = y
    let names = []
    if (title) {
      g.font = font(small, 560)
      names = wrap(g, title, 254)
      y += names.length * (small + 5) + 3
    }
    const bh = rows.length * h + 20
    blocks.push({ kind, top, x, y, w, bh, rows, h, px, idx, mine, names, end: y + bh })
    y += bh + 13
  }
  block([m.contact, m.when].filter(Boolean).join(' · '), 'meta')
  m.ms.forEach((a, i) => block(a.s, 'msg', i))
  block(m.note, 'note')
  return { blocks, starts, fs, small, max: max(0, y + 6 - VH) }
}
function chatBase(g, m, tex) {
  const { s, contact, clock } = m,
    [bg, ink, sub, incoming, out, fg] = s.ui
  rect(g, 0, 0, SW, SH, bg)
  local(g, () => {
    g.globalAlpha = 0.055
    image(g, tex.screen, 0, 0, SW, SH)
  })
  rect(g, 0, 0, SW, TOP, incoming)
  rect(g, 0, TOP + VH, SW, SH - TOP - VH, incoming)
  status(g, ink, clock)
  line(g, 0, TOP - 0.5, SW, TOP - 0.5, sub + '44')
  line(g, 0, TOP + VH + 0.5, SW, TOP + VH + 0.5, sub + '44')
  g.lineCap = 'round'
  line(g, 28, 60, 19, 69, ink, 2.3)
  line(g, 19, 69, 28, 78, ink, 2.3)
  avatar(g, contact, 61, 69, 20, s)
  text(g, contact || s.labels.header, 91, 60, 18, ink, 185, 'left', 680)
  text(g, s.labels.header, 91, 84, 14, sub, 188)
  emblem(g, s, tex.emblem, 299, 69, 16, out)
  text(g, s.labels.stamp, 22, 678, 14, sub, 118)
  text(g, '已读', 306, 678, 14, sub, 85, 'right')
  rect(g, 118, 694, 96, 4, ink, 2)
}
function chatWindow(g, m, L, scroll, highlight) {
  const [bg, ink, sub, incoming, out, fg] = m.s.ui
  g.clearRect(0, 0, SW, VH)
  const pos = round(scroll * 2) / 2
  let lo = 0,
    hi = L.blocks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (L.blocks[mid].end < pos) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < L.blocks.length; i++) {
    const b = L.blocks[i]
    if (b.top > pos + VH) break
    const { x, w, bh, mine, names, h, rows, px, idx } = b,
      y = b.y - pos,
      meta = idx === -1
    let color = meta ? sub : mine ? fg : ink
    if (!meta) {
      const by = b.top - pos,
        nh = L.small + 5
      for (let j = max(0, floor(-by / nh) - 1); j < names.length && by + j * nh < VH; j++)
        text(
          g,
          names[j],
          mine ? 318 : 53,
          by + j * nh + nh * 0.5,
          L.small,
          sub,
          254,
          mine ? 'right' : 'left',
          560,
          true,
        )
      if (!mine && y < VH && y > -36) avatar(g, m.ms[idx].name || m.contact, 27, y + 16, 16, m.s)
      if (y < VH) {
        rect(g, x, y + 1.5, w, bh, '#1b273711', 17)
        rect(g, x, y, w, bh, mine ? out : incoming, 17)
        if (idx === highlight) edge(g, x - 1.5, y - 1.5, w + 3, bh + 3, 18, mine ? sub : out, 2)
      }
    } else if (b.kind === 'note') rect(g, x, y, w, bh, incoming, 15)
    const first = max(0, floor((-y - 10) / h))
    for (let j = first; j < rows.length && y + 10 + j * h < VH; j++)
      text(
        g,
        rows[j],
        meta ? 166 : x + 13,
        y + 10 + (j + 0.5) * h,
        px,
        color,
        meta ? 274 : w - 26,
        meta ? 'center' : 'left',
        500,
        true,
      )
  }
  if (L.max > 0) {
    const k = max(26, (VH * VH) / (VH + L.max))
    rect(g, 326, 3 + (VH - k - 6) * clamp(pos / L.max), 3, k, sub + '96', 1.5)
  }
}
function plates(m, tex, fs, read, d) {
  const all = []
  function board(w, h, fn) {
    const c = canvas(w, h, d)
    all.push(c)
    const g = c.getContext('2d')
    if (!g) throw Error('Canvas 2D 不可用')
    g.scale(d, d)
    fn(g)
    return c
  }
  try {
    let L
    const shell = board(360, 740, (g) => chassis(g, m.s, tex)),
      wall = board(SW, SH, (g) => wallpaper(g, m.s, tex)),
      lock = board(SW, SH, (g) => lockPlate(g, m, tex, read, fs)),
      base = board(SW, SH, (g) => {
        chatBase(g, m, tex)
        L = layout(g, m, fs)
      }),
      win = board(SW, VH, () => {})
    let last = NaN,
      hit = -1
    return {
      shell,
      wall,
      lock,
      base,
      L,
      windowAt(p, i) {
        const k = round(p * 2) / 2
        if (k !== last || hit !== i) {
          chatWindow(win.getContext('2d'), m, L, k, i)
          last = k
          hit = i
        }
        return win
      },
      newLock(v) {
        const g = lock.getContext('2d')
        g.clearRect(0, 0, SW, SH)
        lockPlate(g, m, tex, v, fs)
      },
      free() {
        all.forEach(release)
      },
    }
  } catch (e) {
    all.forEach(release)
    throw e
  }
}
// 三、实时舞台。以同一个仿射矩阵做投影及逆向拾取；玻璃反光置于发光层之上，文字不做网格变形。
function pose(u, v, l, open, dx, dy) {
  const t = (-0.009 + 0.009 * open + u * 0.012) * (1 - open * 0.65),
    k = 1 + 0.012 * l
  return [k * cos(t), k * sin(t) + v * 0.003, -k * sin(t) + u * 0.004, k * cos(t), 222 + dx, 400 + dy - 6 * l]
}
function project(M, x, y) {
  const [a, b, c, d, e, f] = M
  return [a * (x - 180) + c * (y - 370) + e, b * (x - 180) + d * (y - 370) + f]
}
function unproject(M, x, y) {
  const [a, b, c, d, e, f] = M,
    D = a * d - b * c
  return [180 + ((x - e) * d - (y - f) * c) / D, 370 + ((y - f) * a - (x - e) * b) / D]
}
function optics(g, m, u, v, l, open, power) {
  const s = m.s,
    r = s.r
  local(g, () => {
    rr(g, 10, 11, 340, 718, r - 10)
    g.clip()
    const x = 156 + 105 * u + 19 * l,
      y = 198 + 95 * v,
      A = (1 - open * 0.77) * (0.22 + 0.78 * s.shine) * (1 + (1 - power) * 1.65)
    g.globalAlpha = clamp(A)
    rect(
      g,
      0,
      0,
      360,
      740,
      lin(
        g,
        x - 205,
        y - 100,
        x + 204,
        y + 103,
        '#bedaff21',
        '#ffffff03',
        '#ffffff2b',
        '#a4d7ff09',
        '#ffffff00',
        '#a6d8ef0c',
      ),
    )
    rect(g, 0, 0, 360, 740, glow(g, 326 + u * 125, 44 + v * 152, 296, '#ffffff35', '#8ad9ff14', '#1b264400'))
    // 窗框反射和分裂高光，离轴移动幅度大于壁纸。
    local(g, () => {
      g.translate(x - 166, y - 340)
      g.transform(1, 0.09, -0.43, 1, 0, 0)
      for (let j = 0; j < 3; j++)
        rect(g, 44 + j * 81, 0, 73, 644, lin(g, 0, 0, 0, 644, '#f5ffff31', '#e3faff09', '#e3faff00'), 3)
      line(g, 292, 0, 292, 539, '#fffafa19', 1.5)
    })
    edge(
      g,
      11,
      12,
      338,
      716,
      r - 11,
      lin(g, 0, 0, 351, 665, '#ffffffde', '#bfe7ff24', '#ffffffe9', '#ffffff00', '#cfe3ff87'),
      1.25,
    )
  })
  edge(
    g,
    10.7,
    11.7,
    338.6,
    716.6,
    r - 10.7,
    lin(g, 0, 0, 350 + u * 80, 708 + v * 160, '#ffffffbf', '#ffffff11', '#ffffff08', '#ffffff68'),
    0.9,
  )
  const hot = 182 + u * 166
  edge(
    g,
    2.2,
    2.2,
    355.6,
    735.6,
    r - 2.2,
    lin(g, hot - 112, 0, hot + 112, 0, '#ffffff00', '#ffffff19', '#ffffffeb', '#ffffff19', '#ffffff00'),
    0.7 + s.shine,
  )
  // 独立的前镜组：黑陶包边、镀膜、孔径和两点反光。
  dot(g, 180, 38, 8.8, '#050610')
  dot(g, 180, 38, 6.1, lin(g, 176, 33, 185, 44, '#676873', '#0d1016', '#454959'))
  dot(g, 180, 38, 5.2, glow(g, 181, 39, 5.6, '#03040b', '#203353', '#0b0c18'))
  dot(g, 180, 38, 2.9, '#030616')
  dot(g, 178.4 + u, 36.2 + v, 1.16, '#aecbffbc')
  dot(g, 182 + u, 40 + v, 0.67, '#9ef2e59a')
  dot(g, 199, 11.7, 1, '#a5cafa25')
}
function render(c, p, m, t, dark) {
  const g = c.getContext('2d'),
    { u, v, l, open, power, dx, dy, scroll, hit, press } = t,
    M = pose(u, v, l, open, dx, dy),
    s = m.s,
    r = s.r,
    [lo, mid, hi] = s.metal
  g.setTransform(c.width / W, 0, 0, c.height / H, 0, 0)
  g.clearRect(0, 0, W, H)
  local(g, () => {
    g.transform(...M)
    g.translate(-180, -370)
    // 有限支撑的软投影。不依赖 CSS filter 或无限扩散阴影，保留四周透明余量。
    const q = 11 + 4 * l
    for (let i = 18; i >= 1; i--) {
      const a = i / 18,
        b = a * q
      rect(
        g,
        2 - 2 * u - b,
        11 + 7 * l - b,
        360 + 2 * b,
        740 + 2 * b,
        dark ? (i > 10 ? '#00000005' : '#0000000d') : i > 10 ? '#11121e03' : '#14142507',
        r + b,
      )
    }
    rect(g, 1, 7, 361, 740, '#09081238', r)
    const edgeMetal = lin(g, 0, 0, 360, 0, lo, mid, hi, lo, mid, lo, hi, lo)
    for (let i = 6; i > 0; i--) rect(g, i * (0.38 - u * 0.16), i, 360, 740, i === 6 ? lo : edgeMetal, r)
    edge(g, 2.5, 5.4, 360, 740, r, '#05050a91', 1.1)
    const key = (x, y, w, h) => {
      rect(g, x, y, w, h, lo, 3)
      rect(g, x + 0.8, y + 0.7, w - 1.6, h - 2, lin(g, 0, y, 0, y + h, hi, mid, lo, mid, hi), 2.3)
      line(g, x + 1.5, y + 4, x + 1.5, y + h - 4, hi, 0.75)
    }
    key(-4, 154, 8, 49)
    key(-4, 217, 8, 49)
    key(354 - (press ? 2 : 0), 183, 12, 80)
    g.drawImage(p.shell, 0, 0, BW, BH)
    local(g, () => {
      g.translate(SX, SY)
      rr(g, 0, 0, SW, SH, r - 12)
      g.clip()
      rect(g, 0, 0, SW, SH, lin(g, 0, 0, SW, SH, '#10151f', '#020307', '#080b10'))
      if (power > 0) {
        if (open > 0) {
          local(g, () => {
            g.globalAlpha = power
            g.translate(0, 46 * (1 - open))
            g.drawImage(p.base, 0, 0, SW, SH)
            g.drawImage(p.windowAt(scroll, hit), 0, TOP, SW, VH)
            rect(g, 0, 0, SW, SH, 'rgba(10,17,30,' + 0.23 * (1 - open) + ')')
          })
        }
        if (open < 1) {
          local(g, () => {
            g.globalAlpha = power * (1 - open * 0.65)
            g.translate(0, -open * SH)
            g.drawImage(p.wall, -5 + u * 4, -6 + v * 4, SW + 10, SH + 12)
            g.drawImage(p.lock, 0, 0, SW, SH)
            status(g, '#ffffff', m.s.labels.header)
          })
        }
      }
    })
    optics(g, m, u, v, l, open, power)
  })
  return M
}
// 四、挂载适配器。所有交互热区限于实物、按键和独立按钮，留白交还宿主 pan-y。
const css = `:host{display:block;max-width:100%;min-width:0;contain:style;overflow-wrap:anywhere}.prop{--ink:#28353c;--muted:#52636b;--line:#62747e44;--plate:#858c9310;color:var(--ink);font:14px/1.5 ${family};margin:0 auto;max-width:680px;min-width:0;touch-action:pan-y}.prop.dark{--ink:#f0f1f2;--muted:#c0c8cf;--line:#dcf2ff42;--plate:#e4f1f90c}.stage{width:100%;max-width:480px;aspect-ratio:444/822;margin:auto;position:relative;isolation:isolate;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}.stream .stage{max-width:386px}.quiet .stage{max-width:434px}canvas{display:block;width:100%;height:100%;pointer-events:none}button{font:inherit;color:inherit;cursor:pointer;box-sizing:border-box;-webkit-tap-highlight-color:transparent;border:1px solid var(--line);background:var(--plate);border-radius:99px;min-height:36px;padding:5px 15px;touch-action:manipulation}button:focus-visible,article:focus-visible{outline:3px solid #4798db;outline-offset:2px}.hit{position:absolute;display:block;touch-action:none;overscroll-behavior:contain;border:0;background:transparent;min-height:0;margin:0;padding:0;border-radius:9px;cursor:grab}.hit:active{cursor:grabbing}.hit:focus-visible{outline-offset:-3px}.side{cursor:pointer;border-radius:8px}.actions{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:7px;padding:0 6px 6px}.hint{font-size:13px;line-height:1.65;color:var(--muted);text-align:center;margin:1px 8px 10px}.quiet .hint,.stream .hint{display:none}.quiet button:not(.hit),.stream button:not(.hit){border-color:transparent;background:none;font-size:13px;padding:5px 9px}.stream .actions{gap:1px}.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}article{font-size:1rem;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text;padding:1em;max-width:100%;border-left:2px solid var(--line)}article h3,article p{margin:.3em 0}article ol{padding-inline-start:1.6em;margin:.6em 0}article li{padding:.25em 0}article small{color:var(--muted)}[hidden]{display:none!important}`
export function hasPhoneTile(skin) {
  return tiles.has(skinOf(skin).key)
}
export function preparePlates({ skin }) {
  const key = skinOf(skin).key
  return { tile: grain(key), key }
}
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  if (initialProps.prepared) {
    const { key, tile } = initialProps.prepared
    if (tiles.has(key)) tile.close?.()
    else tiles.set(key, tile)
  }
  const host = document.createElement('div'),
    sh = host.attachShadow({ mode: 'open' })
  root.append(host)
  sh.innerHTML = `<style>${css}</style><section class="prop" aria-label="手机聊天记录"><div class="stage"><button type="button" class="hit glass" aria-describedby="guide"></button><button type="button" class="hit side"></button><button type="button" class="hit grip" aria-label="拾起手机，拖动后松手放回"></button></div><div class="hint" id="guide"></div><nav class="actions" aria-label="手机操作"><button type="button" data-act="main"></button><button type="button" data-act="power"></button><button type="button" data-act="copy">纯文本</button></nav><div class="sr" role="status" aria-live="polite"></div><article tabIndex="-1"></article></section>`
  const $ = (q) => sh.querySelector(q),
    prop = $('.prop'),
    stage = $('.stage'),
    glass = $('.glass'),
    side = $('.side'),
    grip = $('.grip'),
    hint = $('.hint'),
    article = $('article'),
    live = $('.sr'),
    cmd = (k) => $('[data-act=' + k + ']')
  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)') || { matches: false },
    off = []
  function listen(el, k, fn, opts) {
    el.addEventListener(k, fn, opts)
    off.push(() => el.removeEventListener(k, fn, opts))
  }
  let props = {},
    fields,
    m,
    state = normal(),
    p = null,
    c = null,
    ro,
    io,
    dead = false,
    visible = false,
    dirty = true,
    copy = false,
    failed = false,
    width = 0,
    seq = 0,
    tex = {},
    sources = {},
    drag = null,
    anim = null,
    raf = 0,
    wheelTimer = 0,
    wheeling = false,
    focusIndex = -1,
    M = pose(0, 0, 0, 0, 0, 0),
    last = 0
  const reduce = () => !!props.reducedMotion || mq.matches,
    plain = () => !!props.plain || copy || failed
  let t = { u: 0, v: 0, l: 0, dx: 0, dy: 0, open: 0, power: 1, scroll: 0, hit: -1, press: false },
    aim = { u: 0, v: 0, l: 0, dx: 0, dy: 0 }
  function articleText() {
    article.replaceChildren()
    const add = (par, k, t) => {
      const el = document.createElement(k)
      el.textContent = t
      par.append(el)
      return el
    }
    add(article, 'h3', m.contact || m.s.labels.header)
    if (m.when) add(article, 'small', m.when)
    const list = add(article, 'ol', '')
    for (const msg of m.ms) {
      const li = add(list, 'li', '')
      if (msg.time) add(li, 'small', msg.time + '  ')
      if (msg.name) add(li, 'strong', msg.name + '：')
      li.append(document.createTextNode(msg.s))
    }
    if (m.note) add(article, 'p', m.note)
  }
  function ui() {
    const a = state.step,
      txt = plain(),
      name = a === 0 ? '熄屏' : a === 1 ? '锁屏' : '阅读中'
    prop.dataset.phase = txt
      ? 'plain'
      : anim || drag || wheeling
        ? 'moving'
        : a === 2
          ? 'open'
          : state.read
            ? 'reopen'
            : a === 0
              ? 'off'
              : 'locked'
    prop.dataset.step = String(a)
    prop.dataset.read = String(state.read)
    prop.dataset.scroll = String(state.scroll)
    prop.dataset.motion = reduce() ? 'reduced' : 'full'
    stage.hidden = txt
    article.hidden = !txt
    cmd('main').hidden = cmd('power').hidden = txt
    cmd('copy').hidden = !!props.plain || failed
    cmd('copy').textContent = copy ? '返回手机' : '纯文本'
    hint.hidden = txt
    cmd('main').textContent = ['唤醒', state.read ? '继续阅读' : '解锁', '锁屏'][a]
    cmd('power').textContent = a ? '熄屏' : '侧键'
    side.setAttribute('aria-label', a ? '侧键，熄屏' : '侧键，唤醒')
    glass.setAttribute(
      'aria-label',
      name +
        '，' +
        m.contact +
        '。' +
        (a === 0
          ? '轻点唤醒'
          : a === 1
            ? '滑动解锁或选择通知。' + m.cards.map((i) => m.ms[i].s.slice(0, 60)).join('；')
            : '上下翻阅，纯文本可复制完整消息'),
    )
    hint.textContent = [
      '轻按右侧键或屏幕唤醒',
      '上滑解锁 · 轻点通知定位 · 拖动上沿拾起',
      '屏内拖动或滚轮翻阅 · 点左上角锁屏 · Esc 返回',
    ][a]
    live.textContent = txt
      ? '纯文本'
      : name + (state.read ? '，已读' : '') + (a === 2 ? '，' + round(state.scroll * 100) + '%' : '')
    prop.setAttribute('aria-busy', String(!!(anim || drag || wheeling)))
  }
  function place(el, x, y, w, h) {
    const a = project(M, x, y),
      b = project(M, x + w, y + h)
    el.style.left = (a[0] / W) * 100 + '%'
    el.style.top = (a[1] / H) * 100 + '%'
    el.style.width = ((b[0] - a[0]) / W) * 100 + '%'
    el.style.height = ((b[1] - a[1]) / H) * 100 + '%'
  }
  function draw() {
    if (!c || !p || dead || plain()) return
    M = render(c, p, m, t, !!props.dark)
    place(glass, 10, 14, 340, 716)
    place(side, 343, 166, 42, 114)
    place(grip, 61, -2, 235, 48)
  }
  function sync() {
    t.open = state.step === 2 ? 1 : 0
    t.power = state.step ? 1 : 0
    t.scroll = state.scroll * (p?.L.max || 0)
    t.hit = focusIndex
    t.press = false
  }
  function removeCanvas() {
    p?.free()
    p = null
    if (c) {
      c.remove()
      release(c)
      c = null
    }
    width = 0
    dirty = true
  }
  function build() {
    const w = stage.getBoundingClientRect().width
    if (!(w > 0) || plain() || !visible || dead) return
    let fresh
    try {
      const fs = clamp(round((15.6 * W) / w), 16, 21),
        d = clamp(ceil((w / W) * (window.devicePixelRatio || 1)), 2, 3)
      fresh = plates(m, tex, fs, state.read, d)
      if (!c) {
        c = canvas(W, H, d)
        c.setAttribute('aria-hidden', 'true')
        stage.prepend(c)
      }
      if (c.width !== W * d) {
        c.width = W * d
        c.height = H * d
      }
      const old = p
      p = fresh
      old?.free()
      width = w
      dirty = false
      sync()
      draw()
      ui()
    } catch (e) {
      console.error('UniversalSmartphoneChat', e)
      failed = true
      removeCanvas()
      ui()
      live.textContent = '无法绘制，已切换为可复制文字'
    }
  }
  function load() {
    const gen = ++seq,
      work = []
    for (const k of keys) {
      const v = props.textures?.[k] || null
      if (v === sources[k] && tex[k]) continue
      sources[k] = v
      tex[k] = null
      if (v) work.push(decode(v).then((im) => [k, im]))
    }
    if (work.length)
      Promise.all(work).then((results) => {
        if (dead || gen !== seq || plain()) return
        for (const [k, im] of results) tex[k] = im
        dirty = true
        if (!drag && !anim && !wheeling) start()
      })
  }
  function start() {
    if (dead || !visible || plain()) return
    const w = stage.getBoundingClientRect().width
    if (w <= 0) return
    if (dirty || !p || abs(width - w) > 0.35) {
      if (drag || anim || wheeling) {
        dirty = true
        return
      }
      if (keys.some((k) => (props.textures?.[k] || null) !== sources[k])) load()
      build()
    } else draw()
  }
  function schedule() {
    if (!raf && !dead && visible && !plain()) raf = frames.requestAnimationFrame(frame)
  }
  function resetPose() {
    aim = { u: 0, v: 0, l: 0, dx: 0, dy: 0 }
    if (reduce()) Object.assign(t, aim)
  }
  function halt() {
    if (raf) frames.cancelAnimationFrame(raf)
    raf = 0
    last = 0
    clearTimeout(wheelTimer)
    wheeling = false
    anim = null
    const d = drag
    drag = null
    if (d && d.el.hasPointerCapture?.(d.id)) d.el.releasePointerCapture(d.id)
    resetPose()
    Object.assign(t, aim)
    sync()
  }
  // 唯一回传出口。装载、换肤、取消、拖动、解码和单帧绘制都不回报。
  function commit(next) {
    const prev = state
    state = normal(next)
    anim = null
    wheeling = false
    sync()
    if (p && prev.read !== state.read) p.newLock(state.read)
    if (dirty) start()
    else draw()
    ui()
    if (prev.step !== state.step || prev.read !== state.read || prev.scroll !== state.scroll)
      props.onStateChange?.({ ...state })
  }
  function settle(next, duration = 322) {
    next = normal(next)
    const target = {
      power: next.step ? 1 : 0,
      open: next.step === 2 ? 1 : 0,
      scroll: next.scroll * (p?.L.max || 0),
    }
    if (reduce() || !visible || !p || !duration) {
      Object.assign(t, target)
      commit(next)
      return
    }
    anim = { next, target, from: { ...t }, begin: performance.now(), duration }
    ui()
    schedule()
  }
  function frame(now) {
    raf = 0
    if (dead || !visible || plain()) return
    const dt = clamp(now - last, 4, 40)
    last = now
    let more = false
    for (const k of Object.keys(aim)) {
      const delta = aim[k] - t[k]
      if (abs(delta) > 0.001 && !reduce()) {
        t[k] += delta * (1 - exp(-dt / (drag ? 42 : 76)))
        more = true
      } else t[k] = aim[k]
    }
    if (anim) {
      const a = anim,
        q = reduce() ? 1 : clamp((now - a.begin) / a.duration),
        f = ease(q)
      for (const k of ['power', 'open', 'scroll'])
        t[k] = mix(a.from[k], a.target[k], k === 'scroll' ? 1 - (1 - q) ** 3 : f)
      if (q === 1) {
        commit(a.next)
        if (dead) return
      } else more = true
    }
    draw()
    if (more) schedule()
  }
  function stopWheel() {
    if (!wheeling) return
    clearTimeout(wheelTimer)
    wheeling = false
    commit({ ...state, scroll: p?.L.max ? clamp(t.scroll / p.L.max) : state.scroll })
  }
  function act(kind, idx = -1) {
    if (dead || plain() || !p || drag || anim) return
    if (wheeling) stopWheel()
    if (dead || !p) return
    resetPose()
    const a = state.step
    if (kind === 'power' || a === 0) {
      focusIndex = -1
      settle({ ...state, step: a ? 0 : 1 }, 205)
      return
    }
    if (kind === 'back' || (a === 2 && kind === 'main')) {
      focusIndex = -1
      settle({ ...state, step: a === 2 ? 1 : 0 }, 288)
      return
    }
    if (a === 1) {
      const jump = idx >= 0 && p.L.starts[idx] != null
      focusIndex = jump ? idx : -1
      t.hit = focusIndex
      const scroll = jump && p.L.max ? clamp((p.L.starts[idx] - 22) / p.L.max) : state.scroll
      t.scroll = scroll * p.L.max
      settle({ ...state, step: 2, read: true, scroll }, 345)
      return
    }
    if (kind === 'latest') {
      focusIndex = t.hit = -1
      settle({ ...state, scroll: 1 }, 215)
    } else if (kind === 'scroll' && p.L.max) {
      focusIndex = t.hit = -1
      settle({ ...state, scroll: clamp(idx / p.L.max) }, 185)
    }
  }
  function locationOf(e, matrix = M) {
    const b = stage.getBoundingClientRect()
    return unproject(matrix, ((e.clientX - b.left) * W) / b.width, ((e.clientY - b.top) * H) / b.height)
  }
  function tap(el, x, y) {
    if (el === side) {
      act('power')
      return
    }
    if (el === grip) {
      if (!reduce()) {
        t.l = 0.96
        t.dy = -3
        resetPose()
        schedule()
      }
      return
    }
    if (!state.step) {
      act('power')
      return
    }
    x -= SX
    y -= SY
    if (state.step === 1) {
      const j = m.cards.findIndex((_, i) => x >= 14 && x <= 318 && y >= cardY(i) && y <= cardY(i) + 94)
      if (j >= 0) act('jump', m.cards[j])
      else if (y > 607) act('main')
      else {
        resetPose()
        schedule()
      }
    } else if (y < TOP && x < 60) act('back')
    else if (y > TOP + VH) act('latest')
    else {
      resetPose()
      schedule()
    }
  }
  function unlock(dy, peak, v) {
    return peak < 7 || dy > 94 || (dy > 25 && v > 0.42)
  }
  function down(e) {
    if (!p || plain() || e.button !== 0 || e.isPrimary === false || drag) return
    e.stopPropagation()
    e.preventDefault()
    if (anim) {
      if (anim.next.step !== 2 || state.step !== 2) return
      anim = null
    }
    if (wheeling) stopWheel()
    if (!p || dead) return
    const el = e.currentTarget,
      [x, y] = locationOf(e)
    try {
      el.setPointerCapture(e.pointerId)
    } catch {}
    el.focus({ preventScroll: true })
    drag = {
      el,
      id: e.pointerId,
      x,
      y,
      M: [...M],
      sx: e.clientX,
      sy: e.clientY,
      start: t.scroll,
      dy: 0,
      peak: 0,
      v: 0,
      time: performance.now(),
    }
    t.press = el === side
    if (!reduce()) {
      aim.l = el === grip ? 1 : 0.3
      aim.u = clamp((x - 180) / 175, -1, 1)
      aim.v = clamp((y - 370) / 350, -1, 1)
    }
    ui()
    schedule()
  }
  function track(e) {
    const d = drag
    if (!d || e.pointerId !== d.id) return
    e.stopPropagation()
    if (e.cancelable) e.preventDefault()
    const [x, y] = locationOf(e, d.M),
      dx = x - d.x,
      dy = d.y - y,
      now = performance.now()
    d.peak = max(d.peak, hypot(dx, dy))
    if (now - d.time > 6) {
      d.v = mix(d.v, (dy - d.dy) / (now - d.time), 0.68)
      d.time = now
    }
    d.dy = dy
    if (!reduce()) {
      const hold = d.el === grip
      aim.u = clamp((x - 180) / 170 + dx / 200, -1, 1)
      aim.v = clamp((y - 370) / 340, -1, 1)
      aim.dx = clamp(dx * 0.09, -5, 5)
      aim.dy = clamp(-dy * 0.066, -4, 4)
      aim.l = hold ? 1 : 0.42
    }
    if (d.el === glass) {
      if (state.step === 1 && !reduce()) t.open = clamp(dy / 215)
      if (state.step === 2 && d.peak >= 7) {
        focusIndex = t.hit = -1
        const raw = d.start + dy,
          limit = p.L.max
        t.scroll = clamp(raw, 0, limit) + (reduce() ? 0 : clamp((raw - clamp(raw, 0, limit)) * 0.18, -21, 21))
      }
    }
    schedule()
  }
  function end(e, cancel = false) {
    const d = drag
    if (!d || e.pointerId !== d.id) return
    if (!cancel) track(e)
    drag = null
    if (d.el.hasPointerCapture?.(d.id)) d.el.releasePointerCapture(d.id)
    t.press = false
    resetPose()
    ui()
    if (cancel) {
      settle(state, 160)
      return
    }
    if (d.peak < 7) {
      tap(d.el, d.x, d.y)
      if (dirty && !anim) start()
      schedule()
      return
    }
    if (d.el === glass && state.step === 1 && unlock(d.dy, d.peak, d.v)) {
      act('main')
      return
    }
    if (d.el === glass && state.step === 2 && p.L.max) {
      const extra = reduce() ? 0 : clamp(d.v * 113, -280, 280)
      settle({ ...state, scroll: clamp((t.scroll + extra) / p.L.max) }, abs(extra) > 8 ? 282 : 145)
      return
    }
    settle(state, 189)
  }
  for (const el of [glass, side, grip]) {
    listen(el, 'pointerdown', down)
    listen(el, 'pointermove', track)
    listen(el, 'pointerup', (e) => end(e))
    listen(el, 'pointercancel', (e) => end(e, true))
    listen(el, 'lostpointercapture', (e) => end(e, true))
    listen(el, 'click', (e) => {
      e.stopPropagation()
      if (e.detail === 0) {
        if (el === grip) tap(el, 180, 0)
        else act(el === side ? 'power' : 'main')
      }
    })
  }
  listen(glass, 'pointermove', (e) => {
    if (!drag && !anim && !reduce() && p && e.pointerType === 'mouse') {
      const [x, y] = locationOf(e)
      aim.u = clamp((x - 180) / 180, -1, 1) * 0.7
      aim.v = clamp((y - 370) / 370, -1, 1) * 0.7
      schedule()
    }
  })
  listen(glass, 'pointerleave', () => {
    if (!drag) {
      resetPose()
      schedule()
    }
  })
  listen(
    glass,
    'wheel',
    (e) => {
      if (state.step !== 2 || !p || plain() || e.ctrlKey) return
      e.stopPropagation()
      e.preventDefault()
      if (drag || (anim && anim.next.step !== 2) || !p.L.max) return
      anim = null
      focusIndex = t.hit = -1
      t.scroll = clamp(
        t.scroll + e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? VH : W / width),
        0,
        p.L.max,
      )
      wheeling = true
      ui()
      if (reduce()) draw()
      else schedule()
      clearTimeout(wheelTimer)
      wheelTimer = setTimeout(stopWheel, 145)
    },
    { passive: false },
  )
  function toggle() {
    if (props.plain || failed) return
    halt()
    copy = !copy
    if (copy) {
      ++seq
      removeCanvas()
      tex = {}
      sources = {}
    }
    ui()
    if (copy) article.focus({ preventScroll: true })
    else {
      start()
      glass.focus({ preventScroll: true })
    }
  }
  listen($('.actions'), 'click', (e) => {
    const btn = e.target.closest('button')
    if (!btn) return
    e.stopPropagation()
    if (btn === cmd('copy')) toggle()
    else act(btn.dataset.act)
  })
  listen(prop, 'keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || props.plain) return
    const k = e.key
    if (copy) {
      if (k === 'Escape') {
        e.stopPropagation()
        toggle()
      }
      return
    }
    if (!p) return
    let task = null
    if (k === 'Escape') {
      task = () => {
        if (drag || anim) {
          halt()
          draw()
          ui()
        } else if (state.step) act('back')
      }
    } else if ((k === 'Enter' || k === ' ') && [glass, grip, side].includes(e.target)) {
      task = () => {
        if (!e.repeat) e.target.click()
      }
    } else if (
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(k)
    ) {
      task = () => {
        if (k === 'ArrowLeft' && state.step) {
          act('back')
          return
        }
        if (state.step !== 2) {
          act('main')
          return
        }
        if (k === 'ArrowRight' || k === 'End') act('latest')
        else
          act(
            'scroll',
            k === 'Home'
              ? 0
              : t.scroll +
                  (k === 'ArrowUp' ? -142 : k === 'ArrowDown' ? 142 : k === 'PageUp' ? -VH * 0.85 : VH * 0.85),
          )
      }
    }
    if (task) {
      e.preventDefault()
      e.stopPropagation()
      task()
    }
  })
  // 语义按钮供读屏按通知直达；不覆盖物理屏上的拖动面。
  const notices = document.createElement('div')
  notices.className = 'sr'
  stage.after(notices)
  function access() {
    notices.replaceChildren()
    for (const i of m.cards) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = '跳到通知：' + m.ms[i].s.slice(0, 80)
      b.tabIndex = -1
      b.onclick = () => {
        if (state.step === 1) act('jump', i)
      }
      notices.append(b)
    }
  }
  function motion() {
    if (reduce()) {
      const n = anim?.next
      halt()
      if (n) commit(n)
      else {
        draw()
        ui()
      }
    } else ui()
  }
  if (mq.addEventListener) listen(mq, 'change', motion)
  else if (mq.addListener) {
    mq.addListener(motion)
    off.push(() => mq.removeListener(motion))
  }
  function update(next = {}) {
    if (dead) return
    halt()
    ++seq
    failed = false
    const old = fields
    props = { ...props, ...next }
    fields = Array.from({ length: 4 }, (_, i) =>
      String(props.fields?.[i] ?? '')
        .replace(/\r\n?/g, '\n')
        .trim(),
    )
    const changed = !old || fields.some((v, i) => v !== old[i])
    m = model(fields, skinOf(props.skin || {}))
    if ('state' in next || changed) {
      state = normal(next.state || {})
      focusIndex = -1
    }
    if ('plain' in next) copy = false
    prop.className =
      'prop ' +
      (['book', 'quiet', 'stream'].includes(props.mode) ? props.mode : 'book') +
      (props.dark ? ' dark' : '')
    articleText()
    access()
    dirty = true
    sync()
    ui()
    if (plain()) {
      removeCanvas()
      tex = {}
      sources = {}
    } else {
      if (visible) load()
      start()
    }
  }
  function dispose() {
    if (dead) return
    dead = true
    ++seq
    halt()
    io?.disconnect()
    ro?.disconnect()
    off.splice(0).forEach((fn) => fn())
    removeCanvas()
    tex = {}
    sources = {}
    props = {}
    m = null
    fields = []
    notices.replaceChildren()
    article.replaceChildren()
    host.remove()
  }
  update(initialProps)
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(() => {
      if (visible && !dead && !plain() && (dirty || abs(stage.getBoundingClientRect().width - width) > 0.35))
        start()
    })
    ro.observe(stage)
  } else listen(window, 'resize', start)
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(
      (entries) => {
        if (dead) return
        visible = entries[entries.length - 1].isIntersecting
        if (visible) start()
        else {
          halt()
          ui()
        }
      },
      { rootMargin: '120px' },
    )
    io.observe(host)
  } else {
    visible = true
    start()
  }
  if (document.fonts?.addEventListener)
    listen(document.fonts, 'loadingdone', () => {
      dirty = true
      start()
    })
  return { update, dispose }
}
