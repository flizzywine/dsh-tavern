// universal-vitals-monitor-fixed.html · 仅保留组件运行时。
import { isLocalImageUrl } from './local-image.js'

/* 一 · 文本、时间和持久状态。数字只取自作者；波形是无单位的叙事图形。 */
const W = 1140,
  H = 1180,
  PI = Math.PI,
  T = 2 * PI,
  clamp = (x, l, h) => Math.max(l, Math.min(h, x)),
  own = (o, k) => Object.prototype.hasOwnProperty.call(o, k),
  str = (x) => String(x ?? '').trim()
const opts = { 抬头: 'header', 印章: 'stamp', 封条: 'seal', 副标题: 'subtitle' }
function parse(line) {
  let a = str(line)
      .replace(/^[【\[]|[】\]]$/g, '')
      .split(/[｜|]/)
      .map(str),
    trigger = a.shift(),
    skin = { labels: {} },
    f = []
  for (let t of a) {
    let m = /^(风格|徽章|抬头|印章|封条|副标题)\s*[=＝]\s*([\s\S]*)$/.exec(t)
    if (!m) {
      f.push(t)
      continue
    }
    let k = m[1],
      v = str(m[2])
    if (own(opts, k)) skin.labels[opts[k]] = v
    else skin[k === '风格' ? 'preset' : 'emblem'] = v
  }
  return { trigger, fields: [f[0] || '', f[1] || '', f[2] || '', f.slice(3).join('｜')], skin }
}
const views = ['waves', 'focus', 'log'],
  viewNames = ['三路波形', '主轨细览', '事件文本'],
  keys = ['power', 'hold', 'snap', 'dial']
function fields(a) {
  return [0, 1, 2, 3].map((i) => str(a?.[i]))
}
function content(f) {
  let rows = [[], [], []],
    free = []
  for (let part of f[1].split(/[;；\n]/)) {
    let m = /^\s*([^=＝:：]+?)\s*[=＝:：]\s*(.*?)\s*$/.exec(part)
    let key = str(m?.[1]).toLowerCase(),
      i = ['心率', 'hr', 'heart rate'].includes(key)
        ? 0
        : ['血氧', 'spo2', 'spo₂'].includes(key)
          ? 1
          : ['呼吸', 'rr', 'resp'].includes(key)
            ? 2
            : -1
    if (i === -1) {
      if (str(part)) free.push(str(part))
    } else rows[i] = m[2].split('→').map(str)
  }
  let state = f[2].toLowerCase(),
    m = /^(警戒|警报|警示|异常|alert|warning)$/.test(state)
      ? 2
      : /^(波动|不稳|fluctuating|unstable)$/.test(state)
        ? 1
        : 0
  return { f, rows, free: free.join('；'), m }
}
function values(d, t) {
  return d.rows.map((a) => (a.length ? a[Math.floor(t / 2) % a.length] || '—' : '—'))
}
function time(t) {
  let n = Math.floor(t * 10),
    pad = (v) => String(v).padStart(2, '0')
  return pad(Math.floor(n / 600) % 100) + ':' + pad(Math.floor(n / 10) % 60) + '.' + (n % 10)
}
function secs(x) {
  return Number.isFinite(x) ? clamp(x, 0, 1e7) : 0
}
function normalize(s) {
  s = s || {}
  let open = !!s.open,
    snapshot =
      s.snapshot && Number.isFinite(s.snapshot.at)
        ? { at: secs(s.snapshot.at), view: views.includes(s.snapshot.view) ? s.snapshot.view : 'waves' }
        : null
  return {
    open,
    read: open || !!s.read,
    view: views.includes(s.view) ? s.view : 'waves',
    paused: open && !!s.paused,
    reviewing: open && !!snapshot && !!s.reviewing,
    elapsed: secs(s.elapsed),
    snapshot,
  }
}
function turn(k, d) {
  return views[(views.indexOf(k) + (d % 3) + 3) % 3]
}
function change(s, id, d = 1) {
  let v = { ...s }
  if (id === 'power') {
    v.open = !s.open
    v.read = true
    v.reviewing = false
    v.paused = false
  } else if (!s.open) return s
  else if (id === 'dial') v.view = turn(s.view, d)
  else if (id === 'hold') {
    if (s.reviewing) v.reviewing = false
    v.paused = s.reviewing ? false : !s.paused
  } else if (id === 'snap') {
    v.reviewing = !s.reviewing
    if (v.reviewing) v.snapshot = { at: s.elapsed, view: s.view }
  } else return s
  return v
}
/* 二 · 表面图板：色板、微纹理、实测排版、可选本地图像。 */
const skins = {
  white: [
    '现代医疗白塑料',
    65,
    '#e3eceb',
    '#526872',
    '#203c44',
    '#008c88',
    '#42e4cf',
    '#04171f',
    ['#66f1b1', '#6bd8ff', '#ffcf7b'],
    0.15,
    26,
  ],
  black: [
    '军用哑黑',
    38,
    '#383f3a',
    '#202721',
    '#f1eed7',
    '#b78335',
    '#ffc35c',
    '#0e130e',
    ['#c7f28d', '#ffbf62', '#e5ead2'],
    0.43,
    9,
  ],
  grey: [
    '工业拉丝灰',
    34,
    '#acb6ba',
    '#465458',
    '#192e33',
    '#c45523',
    '#ff8958',
    '#11171d',
    ['#ffbd6a', '#6adbec', '#f6f7e9'],
    0.48,
    65,
  ],
  crt: [
    '复古绿 CRT',
    90,
    '#bcb492',
    '#515649',
    '#27332a',
    '#45684e',
    '#abff87',
    '#021508',
    ['#95ff88', '#c0ffa0', '#75ed96'],
    0.29,
    17,
  ],
  blue: [
    '未来冷蓝',
    53,
    '#233f63',
    '#142c49',
    '#d5f6ff',
    '#2366a6',
    '#5feaff',
    '#030f2b',
    ['#67eeff', '#b8a6ff', '#7aaeff'],
    0.22,
    58,
  ],
}
const emblems = ['compass', 'star', 'anchor', 'wing', 'crown', 'seal', 'gear', 'crest', 'none']
const defaults = {
  header: 'VITALS',
  stamp: 'SIM',
  seal: 'S • 03',
  subtitle: 'PORTABLE  /  MONITOR',
  power: '电源',
  hold: '暂停',
  resume: '恢复',
  snap: '快照',
  back: '返回',
  dial: '切换视图',
  standby: '按电源开机',
  subject: '对象',
  values: '读数',
  status: '状态',
  note: '备注',
}
function skinOf(input) {
  input = input || {}
  let k = str(input.preset).toLowerCase(),
    id = own(skins, k)
      ? k
      : /复古|绿屏|绿crt|crt|retro/.test(k)
        ? 'crt'
        : /军用|哑黑|黑色|military|tactical/.test(k)
          ? 'black'
          : /工业|拉丝|灰色|industrial|gray/.test(k)
            ? 'grey'
            : /未来|冷蓝|蓝色|future/.test(k)
              ? 'blue'
              : 'white'
  let emblem = str(input.emblem).toLowerCase(),
    labels = { ...defaults }
  for (let key of Object.keys(labels)) if (own(input.labels || {}, key)) labels[key] = str(input.labels[key])
  let [name, r, body, rim, ink, key, lit, base, tone, grain, shine] = skins[id]
  return {
    name,
    r,
    body,
    rim,
    ink,
    key,
    lit,
    base,
    tone,
    grain,
    shine,
    id,
    emblem: emblems.includes(emblem) ? emblem : 'compass',
    labels,
  }
}
function sheet(w, h) {
  let a = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  a.width = w
  a.height = h
  return a
}
function drop(a) {
  if (a) {
    a.width = 0
    a.height = 0
  }
}
function ctx(a) {
  let c = a.getContext('2d')
  if (!c) throw Error('Canvas 2D 不可用')
  return c
}
function ramp(g, a) {
  if (a.length < 2) throw Error('缺少色阶')
  a.forEach((v, i) => g.addColorStop(i / (a.length - 1), v))
  return g
}
function L(c, x, y, u, v, ...a) {
  return ramp(c.createLinearGradient(x, y, u, v), a)
}
function R(c, x, y, r, ...a) {
  return ramp(c.createRadialGradient(x, y, 0, x, y, r), a)
}
function rr(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
function draw(c, col, k) {
  if (k) {
    c.strokeStyle = col
    c.lineWidth = k
    c.stroke()
  } else {
    c.fillStyle = col
    c.fill()
  }
}
function box(c, x, y, w, h, r, col, k) {
  rr(c, x, y, w, h, r)
  draw(c, col, k)
}
function dot(c, x, y, r, col, k) {
  c.beginPath()
  c.arc(x, y, r, 0, T)
  draw(c, col, k)
}
function path(c, p, close = true) {
  c.beginPath()
  p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
  if (close) c.closePath()
}
function line(c, p, col, k = 1) {
  path(c, p, false)
  draw(c, col, k)
}
function poly(c, p, col) {
  path(c, p)
  draw(c, col)
}
function haze(c, x, y, rx, ry, col) {
  c.save()
  c.translate(x, y)
  c.scale(rx, ry)
  c.fillStyle = R(c, 0, 0, 1, col, col.slice(0, 7) + '00')
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}
function clip(c, x, y, w, h, r) {
  c.save()
  rr(c, x, y, w, h, r)
  c.clip()
}
function tint(hex, v, glint = 0) {
  let a = parseInt(hex.slice(1, 7), 16)
  return (
    '#' +
    [16, 8, 0]
      .map((b) =>
        clamp(Math.round(((a >> b) & 255) * v + glint), 0, 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
const sans = 'system-ui,"PingFang SC","Microsoft YaHei",sans-serif',
  mono = 'ui-monospace,Consolas,"Liberation Mono",monospace'
function font(c, n, b = 600, f = sans) {
  c.font = b + ' ' + n + 'px ' + f
  c.textBaseline = 'middle'
}
function text(c, s, x, y, n, col, w = 800, align = 'left', b = 600, f = sans) {
  if (s == null || s === '') return
  font(c, n, b, f)
  c.fillStyle = col
  c.textAlign = align
  let a = Array.from(String(s).slice(0, 350).replace(/\s+/g, ' '))
  if (c.measureText(a.join('')).width > w || String(s).length > 350) {
    while (a.length && c.measureText(a.join('') + '…').width > w) a.pop()
    a.push('…')
  }
  c.fillText(a.join(''), x, y)
}
function wrap(c, text, w, max = Infinity) {
  let out = [],
    row = '',
    more = false
  const close = /^[，。！？；、：）》】」』…,.!?:;)\]]/u
  function push() {
    out.push(row.trimEnd())
    row = ''
    if (out.length >= max) more = true
  }
  outer: for (let p of String(text).split(/\r?\n/)) {
    if (more) break
    for (let token of p.match(/[a-zA-Z0-9_’'\-]{1,48}|./gu) || []) {
      if (!row && !token.trim()) continue
      if (row && c.measureText(row + token).width > w) {
        let carry = ''
        if (close.test(token) || /[（【《「『(]$/.test(row)) {
          let a = Array.from(row)
          if (a.length > 1) {
            carry = a.pop()
            row = a.join('')
          }
        }
        push()
        if (more) break outer
        row = carry
      }
      if (c.measureText(row + token).width > w) {
        for (let ch of token) {
          if (row && c.measureText(row + ch).width > w) {
            push()
            if (more) break outer
          }
          row += ch
        }
      } else if (token.trim() || row) row += token
    }
    push()
  }
  return out
}
const tiles = new Map()
function grain(id) {
  if (tiles.has(id)) return tiles.get(id)
  let a = sheet(256, 256),
    c = ctx(a),
    d = c.createImageData(256, 256),
    n = 35439,
    rand = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let y = 0; y < 256; y++) {
    let g = (rand() - 0.5) * 66
    for (let x = 0; x < 256; x++) {
      let i = (y * 256 + x) * 4,
        v = (rand() + rand() - 1) * 85
      if (id === 'grey') v = v * 0.42 + g + 21 * Math.sin((y * PI) / 2)
      if (id === 'black') v += 26 * Math.cos(((x - y) * PI) / 4) * Math.sin(((x + y) * PI) / 4)
      if (id === 'crt') v += 23 * Math.cos((x * PI) / 4) * Math.cos((y * PI) / 4)
      if (id === 'blue') v += 22 * Math.sin(((x + y) * PI) / 8)
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v > 0 ? 255 : 0
      d.data[i + 3] = Math.abs(v)
    }
  }
  c.putImageData(d, 0, 0)
  tiles.set(id, a)
  return a
}
function texture(c, s, x, y, w, h, k = s.grain) {
  c.save()
  c.globalAlpha = k
  c.fillStyle = c.createPattern(grain(s.id), 'repeat')
  c.fillRect(x, y, w, h)
  c.restore()
}
async function decode(v) {
  if (typeof v === 'string') {
    if (!isLocalImageUrl(v)) throw Error('仅限本地图片')
    let a = new Image()
    a.src = v
    v = a
  }
  if (!v) throw Error('无图片')
  if (typeof v.decode === 'function' && (!v.complete || !v.naturalWidth)) await v.decode()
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
function photo(c, img, x, y, w, h, opacity, contain = false) {
  if (!img) return
  let a = img.naturalWidth || img.width,
    b = img.naturalHeight || img.height,
    k = (contain ? Math.min : Math.max)(w / a, h / b)
  if (!(a && b && Number.isFinite(k))) throw Error('尺寸无效')
  clip(c, x, y, w, h, 0)
  try {
    c.globalAlpha = opacity
    c.drawImage(img, x + (w - a * k) / 2, y + (h - b * k) / 2, a * k, b * k)
  } finally {
    c.restore()
  }
}
function mark(c, s, x, y, r, col, img) {
  let id = s.emblem
  if (id === 'none') return
  if (img) {
    photo(c, img, x - r, y - r, r * 2, r * 2, 1, true)
    return
  }
  c.save()
  c.translate(x, y)
  c.scale(r / 50, r / 50)
  c.lineCap = c.lineJoin = 'round'
  let pen = (p, k = 5) => line(c, p, col, k),
    ring = (x, y, r, k = 4) => dot(c, x, y, r, col, k),
    star = (n, r, a) =>
      poly(
        c,
        Array.from({ length: 2 * n }, (_, i) => [
          Math.sin((i * PI) / n) * (i % 2 ? a : r),
          -Math.cos((i * PI) / n) * (i % 2 ? a : r),
        ]),
        col,
      )
  switch (id) {
    case 'star':
      star(5, 49, 22)
      break
    case 'compass':
      ring(0, 0, 34, 3)
      for (let i = 0; i < 4; i++) {
        poly(
          c,
          [
            [0, -50],
            [10, -10],
            [0, 0],
          ],
          col,
        )
        pen(
          [
            [0, -49],
            [-10, -10],
            [0, 0],
          ],
          3,
        )
        c.rotate(PI / 2)
      }
      break
    case 'anchor':
      ring(0, -34, 9, 6)
      pen(
        [
          [0, -24],
          [0, 41],
        ],
        7,
      )
      pen(
        [
          [-23, -16],
          [23, -16],
        ],
        6,
      )
      for (let d of [-1, 1]) {
        pen(
          [
            [0, 41],
            [d * 24, 32],
            [d * 39, 10],
          ],
          6,
        )
        poly(
          c,
          [
            [d * 24, 10],
            [d * 44, -3],
            [d * 45, 21],
          ],
          col,
        )
      }
      break
    case 'wing':
      for (let d of [-1, 1])
        for (let i = 0; i < 4; i++)
          pen(
            [
              [d * 6, -9 + i * 12],
              [d * (31 - i * 5), -16 + i * 12],
              [d * (48 - i * 6), -32 + i * 13],
            ],
            6,
          )
      break
    case 'crown':
      pen(
        [
          [-33, 25],
          [-44, -25],
          [-20, -7],
          [0, -37],
          [20, -7],
          [44, -25],
          [33, 25],
          [-33, 25],
        ],
        6,
      )
      pen([
        [-32, 37],
        [32, 37],
      ])
      break
    case 'seal':
      for (let j = 0; j < 16; j++) {
        dot(c, 0, -39, 5, col)
        c.rotate(T / 16)
      }
      ring(0, 0, 30)
      star(6, 23, 12)
      break
    case 'gear':
      ring(0, 0, 30, 14)
      ring(0, 0, 12)
      for (let i = 0; i < 10; i++) {
        box(c, -6, -46, 12, 15, 2, col)
        c.rotate(T / 10)
      }
      break
    case 'crest':
      pen(
        [
          [0, -43],
          [39, -30],
          [35, 9],
          [21, 31],
          [0, 46],
          [-21, 31],
          [-35, 9],
          [-39, -30],
          [0, -43],
        ],
        6,
      )
      pen(
        [
          [0, -39],
          [0, 40],
        ],
        5,
      )
      pen(
        [
          [-34, -8],
          [34, -8],
        ],
        5,
      )
      break
  }
  c.restore()
}
function screw(c, x, y, a) {
  c.save()
  c.translate(x, y)
  dot(c, 0, 1, 11, '#ffffff75')
  dot(c, 0, 0, 10, '#101c22')
  dot(c, 0, 0, 8, L(c, -4, -9, 5, 9, '#edf3ee', '#88999a', '#4a5a5d', '#adb9b8'))
  c.rotate(a)
  for (let i = 0; i < 2; i++) {
    line(
      c,
      [
        [-5, 1],
        [5, 1],
      ],
      '#ebffff82',
      3,
    )
    line(
      c,
      [
        [-5, 0],
        [5, 0],
      ],
      '#16252b',
      3,
    )
    c.rotate(PI / 2)
  }
  c.restore()
}
function powerIcon(c, x, y, r, col) {
  c.beginPath()
  c.arc(x, y, r, -PI * 0.31, PI * 1.31)
  draw(c, col, r * 0.21)
  line(
    c,
    [
      [x, y - r * 1.22],
      [x, y - 0.12 * r],
    ],
    col,
    r * 0.21,
  )
}
const centers = [
  [160, 581, 23],
  [350, 581, 22],
  [538, 581, 22],
  [816, 584, 68],
]
function build(s, img, scale) {
  let a = sheet(Math.round(1000 * scale), Math.round(700 * scale)),
    b = sheet(Math.round(840 * scale), Math.round(384 * scale))
  try {
    let c = ctx(a),
      l = s.labels
    c.scale(a.width / 1000, a.height / 700)
    box(
      c,
      0,
      0,
      1000,
      700,
      0,
      L(c, 160, 15, 540, 694, tint(s.body, 1.06), s.body, tint(s.body, 0.965), tint(s.body, 0.88)),
    )
    texture(c, s, 0, 0, 1000, 700)
    photo(c, img.body, 0, 0, 1000, 700, 0.32)
    mark(c, s, 105, 47, 18, s.ink, img.emblem)
    text(c, l.header, 135, 48, 28, s.ink, 196, 'left', 800)
    text(c, l.subtitle, 340, 48, 16, s.ink, 242, 'left', 600, mono)
    text(c, l.seal, 681, 48, 17, s.ink, 121, 'left', 700, mono)
    box(c, 809, 33, 78, 29, 5, s.ink, 2)
    text(c, l.stamp, 848, 48, 18, s.ink, 70, 'center', 800, mono)
    for (let x of [47, 953]) for (let y of [108, 622]) screw(c, x, y, x + y)
    for (let x of [252, 444, 631]) {
      line(
        c,
        [
          [x, 535],
          [x, 624],
        ],
        '#071a262a',
        2,
      )
      line(
        c,
        [
          [x + 2, 534],
          [x + 2, 623],
        ],
        '#ffffff48',
        1,
      )
    }
    for (let j = 0; j < 8; j++) {
      let y = 538 + j * 12
      box(c, 651, y + 2, 52, 7, 3, '#ffffff69')
      box(c, 651, y, 52, 7, 3, '#1b262d')
      box(c, 654, y + 1, 46, 3, 1, '#060c12')
    }
    for (let q = -20; q <= 20; q++) {
      let t = (q * PI) / 27,
        cs = Math.sin(t),
        sn = -Math.cos(t),
        r = q % 4 === 0 ? 87 : 80
      line(
        c,
        [
          [816 + cs * 73, 584 + sn * 73],
          [816 + cs * r, 584 + sn * r],
        ],
        s.ink,
        q % 4 === 0 ? 3 : 1.6,
      )
    }
    if (s.id === 'black' || s.id === 'grey')
      for (let i = 0; i < 5; i++)
        poly(
          c,
          [
            [597 + i * 12, 39],
            [604 + i * 12, 39],
            [593 + i * 12, 57],
            [586 + i * 12, 57],
          ],
          s.key,
        )
    if (s.id === 'blue') for (let x of [44, 953]) box(c, x, 160, 3, 352, 1, s.lit)
    c = ctx(b)
    c.scale(b.width / 840, b.height / 384)
    photo(c, img.screen, 0, 0, 840, 384, 0.15)
    if (s.id === 'crt') {
      for (let y = 0; y < 384; y += 4) box(c, 0, y, 840, 1.4, 0, '#00110364')
      box(c, 0, 0, 840, 384, 0, R(c, 420, 192, 470, '#81ff7c09', '#00280904', '#00160466'))
    } else if (s.id === 'blue')
      for (let y = 0; y < 384; y += 5)
        line(
          c,
          [
            [0, y],
            [840, y],
          ],
          '#88eaff0d',
        )
    return {
      a,
      b,
      destroy() {
        drop(a)
        drop(b)
      },
    }
  } catch (e) {
    drop(a)
    drop(b)
    throw e
  }
}
/* 三 · 三维舞台。X 向右，Y 向下，正 Z 指向前盖。等距平行光路模拟长焦产品镜头。
   旋转空间中的每个顶点，保留视线深度；独立闭合环带＋前后盖，剔除背面。
   观察锥限定在右上前方，按装配层从后向前遮挡；只让共面的印刷层使用仿射 UV。 */
function camera(a = 0, b = 0) {
  let y = ((32 + 9 * a) * PI) / 180,
    e = ((18 + 5 * b) * PI) / 180,
    C = Math.cos(y),
    S = Math.sin(y),
    U = Math.cos(e),
    V = Math.sin(e)
  return (x, h, z) => [
    570 + C * (x - 500) - S * (z + 150),
    565 + U * (h - 300) + V * (S * (x - 500) + C * (z + 150)),
    U * (S * (x - 500) + C * (z + 150)) - V * (h - 300),
  ]
}
function contour(x, y, w, h, r, n = 8) {
  let q = []
  for (let i = 0; i < 4; i++)
    for (let j = 0; j <= n; j++) {
      let a = ((i - 1 + j / n) * PI) / 2
      q.push([
        x + (i === 0 || i === 1 ? w - r : r) + r * Math.cos(a),
        y + (i === 0 || i === 3 ? r : h - r) + r * Math.sin(a),
      ])
    }
  return q
}
function area(q) {
  let a = 0
  q.forEach(([x, y], i) => {
    let [u, v] = q[(i + 1) % q.length]
    a += x * v - y * u
  })
  return a / 2
}
function shell(R) {
  return [
    [-300, 24],
    [-298, 14],
    [-292, 6],
    [-283, 1],
    [-276, 0],
    [-103, 0],
    [-98, 2],
    [-95, 5],
    [-85, 5],
    [-82, 1],
    [-77, 0],
    [-25, 0],
    [-15, 2],
    [-7, 7],
    [-2, 15],
    [0, 25],
  ].map(([z, d]) => contour(d, d, 1000 - 2 * d, 700 - 2 * d, R - d).map(([x, y]) => [x, y, z]))
}
function barrel(h) {
  return [
    [10, 59],
    [14, 63],
    [h - 6, 63],
    [h - 2, 60],
    [h, 56],
  ].map(([z, r]) =>
    Array.from({ length: 96 }, (_, i) => [816 + r * Math.cos((i * T) / 96), 584 + r * Math.sin((i * T) / 96), z]),
  )
}
const front = (x, y, z) => [x, y, z],
  side = (u, v, w) => [1000 + w, v, -u],
  topMap = (u, v, w) => [u, -w, v]
function rings(x, y, w, h, r, z0, z1, b = 3, map = front) {
  b = Math.min(b, r - 0.2, (z1 - z0) * 0.45)
  return [
    [z0, b],
    [z0 + b, 0],
    [z1 - b, 0],
    [z1 - b * 0.25, b * 0.33],
    [z1, b],
  ].map(([z, k]) => contour(x + k, y + k, w - 2 * k, h - 2 * k, r - k, 5).map(([u, v]) => map(u, v, z)))
}
function circle(x, y, r, z, n = 64) {
  return Array.from({ length: n }, (_, i) => [x + Math.cos((i * T) / n) * r, y + Math.sin((i * T) / n) * r, z])
}
function plane(c, p, map, z, fn) {
  let q = (x, y) => p(...map(x, y, z)),
    [x, y] = q(0, 0),
    [u, v] = q(1, 0),
    [i, j] = q(0, 1)
  c.save()
  try {
    c.transform(u - x, v - y, i - x, j - y, x, y)
    fn(c)
  } finally {
    c.restore()
  }
}
function unit(a) {
  let k = Math.hypot(...a) || 1
  return a.map((x) => x / k)
}
function sub(a, b) {
  return a.map((v, i) => v - b[i])
}
function inner(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function norm(q) {
  let [a, b, c] = sub(q[1], q[0]),
    [d, e, f] = sub(q[q.length - 1], q[0])
  return unit([b * f - c * e, c * d - a * f, a * e - b * d])
}
function solid(c, p, s, rs, paint, track) {
  let V = unit([0, 1, 2].map((i) => p(+(i === 0), +(i === 1), +(i === 2))[2] - p(0, 0, 0)[2])),
    sun = unit([-0.43, -0.85, 0.65]),
    half = unit(sun.map((x, i) => x + V[i]))
  let last, prev
  function facet(q, screen, j, i) {
    if (area(screen) < 0.0001) return
    let n = norm(q),
      color = typeof paint === 'function' ? paint(j, i, n) : paint
    let lam = 0.635 + 0.57 * Math.max(0, inner(n, sun)) + 0.075 * Math.max(0, n[0]),
      fres = Math.pow(1 - clamp(inner(n, V), 0, 1), 3),
      spec = Math.pow(Math.max(0, inner(n, half)), s.shine)
    let col = tint(color, lam, (s.id === 'black' ? 13 : s.id === 'grey' ? 66 : 40) * spec + fres * 12)
    path(c, screen)
    draw(c, col)
    draw(c, col, 0.85)
  }
  rs.forEach((ring, j) => {
    let a = ring.map((t) => p(...t))
    if (track) for (let v of a) track(v)
    if (!j) facet(ring.slice().reverse(), a.slice().reverse(), 0, 0)
    if (last)
      a.forEach((v, i) => {
        let k = (i + 1) % a.length
        facet([prev[i], prev[k], ring[k], ring[i]], [last[i], last[k], a[k], v], j, i)
      })
    prev = ring
    last = a
  })
  facet(prev, last, rs.length, 0)
  return last
}
function frame(c, p, s, pack, d, st, o, track) {
  let l = s.labels,
    r = s.r,
    view = turn(st.view, o.delta),
    accent = d.m === 2 ? '#ff8065' : d.m === 1 ? '#ffcb77' : s.lit,
    light = st.open ? accent : '#b2c8c8',
    gr = s.id === 'crt' ? 42 : s.id === 'grey' ? 12 : 24
  let put = (rs, col) => solid(c, p, s, rs, col, track),
    part = (x, y, w, h, r, z0, z1, b, col, map = front) => put(rings(x, y, w, h, r, z0, z1, b, map), col),
    face = (z, fn) => plane(c, p, front, z, fn),
    sideInk = (z, fn) => plane(c, p, side, z, fn),
    top = (z, fn) => plane(c, p, topMap, z, fn)
  c.lineJoin = c.lineCap = 'round'
  /* 地面与四个触地脚：投影与地面同向，不烘焙在机身贴图上。 */
  top(-746, () => {
    haze(c, 505, -143, 578, 335, '#15202e88')
    haze(c, 508, -136, 520, 226, '#101820a6')
    for (let z of [-233, -66]) for (let x of [132, 868]) haze(c, x, z, 128, 82, '#050a12e5')
  })
  for (let z of [-274, -107])
    for (let x of [55, 791]) {
      part(x, 695, 154, 51, 13, z, z + 82, 7, '#212b32')
      part(x + 1, 699, 152, 17, 6, z + 1, z + 83, 3, s.rim)
      face(z + 82, () => {
        for (let i = 0; i < 12; i++) box(c, x + 13 + 11 * i, 722, 5, 15, 2, '#0b1318')
      })
    }
  let cap = put(shell(r), (j, i, n) =>
    j === 8
      ? '#14232b'
      : j === 7 || j === 9
        ? s.rim
        : j < 5
          ? tint(s.body, 0.86)
          : j === 5
            ? tint(s.body, 0.93)
            : s.body,
  )
  /* 侧面散热舱，散热片沿局部第三轴挤出；后部检修盖和防水插口。 */
  sideInk(0, () => {
    texture(c, s, 104, r, 171, 700 - 2 * r)
    box(c, 108, r, 164, 700 - 2 * r, 10, L(c, 120, 70, 200, 670, '#ffffff0c', '#0d253238'))
    box(c, 116, 98, 148, 302, 18, '#ffffff52', 3)
    box(c, 116, 95, 148, 302, 18, '#16252c')
    box(c, 122, 102, 136, 288, 14, '#080f15')
    box(c, 114, 415, 151, 187, 14, '#14212b', 2.8)
    box(c, 118, 419, 143, 179, 12, '#ffffff24', 2)
    for (let x of [132, 247]) for (let y of [435, 581]) screw(c, x, y, x + y)
    box(c, 143, 461, 94, 94, 16, '#151e23')
    dot(c, 190, 508, 41, '#56646b')
    dot(c, 190, 508, 36, '#101b24')
    dot(c, 190, 508, 29, '#030b10')
    for (let i = 0; i < 6; i++)
      dot(c, 190 + 18 * Math.cos((i * T) / 6), 508 + 18 * Math.sin((i * T) / 6), 3, '#cfc6a3')
    text(c, 'A U X', 190, 573, 15, s.ink, 75, 'center')
    box(c, 36, 117, 27, 458, 12, '#101c2444')
    for (let i = 0; i < 18; i++) box(c, 37, 128 + i * 24, 25, 6, 3, '#0b1f284d')
  })
  for (let i = 12; i >= 0; i--) part(125, 112 + i * 21, 130, 11, 4, 0, 6, 2, tint(s.rim, 1.34), side)
  /* 提手压在顶壳上，横梁下面保留可透视的空气。 */
  top(0, () => {
    texture(c, s, r, -274, 1000 - 2 * r, 169)
    box(c, r, -273, 1000 - 2 * r, 164, 8, L(c, 0, -273, 0, -109, '#13283b1a', '#ffffff04'))
    haze(c, 543, -126, 321, 82, '#14202b59')
    for (let x of [255, 745]) haze(c, x + 8, -146, 107, 86, '#0d1723ba')
    for (let i = 0; i < 7; i++) {
      box(c, 108 + i * 13, -236, 7, 104, 3, '#ffffff85')
      box(c, 107 + i * 13, -238, 7, 104, 3, s.rim)
    }
    for (let x of [147, 854]) screw(c, x, -57, 1.1)
    box(c, 313, -64, 374, 14, 5, '#0a25321d')
  })
  for (let x of [255, 745]) {
    part(x - 55, -21, 110, 23, 9, -206, -100, 5, s.rim)
    part(x - 44, -34, 88, 20, 7, -195, -108, 4, tint(s.body, 0.86))
    part(x - 34, -150, 68, 128, 17, -185, -113, 9, s.body)
    face(-113, () => {
      box(c, x - 21, -105, 42, 69, 14, '#15272e22')
      screw(c, x, -59, 0.53)
    })
  }
  part(221, -161, 558, 62, 24, -186, -111, 12, s.body)
  part(299, -165, 402, 69, 22, -190, -106, 10, s.rim)
  for (let x of [305, 681]) part(x, -164, 14, 67, 6, -192, -104, 3, s.key)
  face(-106, () => {
    for (let j = 0; j < 30; j++) {
      let x = 329 + j * 11.7
      box(c, x, -154, 5, 46, 2, '#08151b65')
      box(c, x + 4, -153, 1.7, 44, 1, '#ffffff41')
    }
  })
  top(165, () => {
    for (let j = 0; j < 30; j++) box(c, 329 + j * 11.7, -179, 5, 62, 2, '#10192042')
  })
  part(810, -13, 123, 15, 6, -191, -113, 3, s.rim)
  part(817, -29, 109, 21, 9, -183, -120, 5, light)
  face(-120, () => {
    for (let x = 825; x < 920; x += 6) box(c, x, -25, 2, 12, 1, '#ffffff78')
  })
  if (st.open) {
    let [x, y] = p(870, -21, -150)
    haze(c, x, y, 83, 35, accent + '51')
  }
  /* 胶印只覆盖前盖的平面，保留所有圆角、接缝和倒角。 */
  c.save()
  path(c, cap)
  c.clip()
  face(0, () => {
    c.drawImage(pack.a, 0, 0, 1000, 700)
    let u = 380 + o.a * 280
    box(
      c,
      0,
      0,
      1000,
      700,
      0,
      L(c, u - 290, 130, u + 280, 320, '#ffffff00', s.id === 'grey' ? '#ffffff35' : '#ffffff12', '#ffffff00'),
    )
    for (let j = 0; j < 7; j++) box(c, 63 + j * 0.8, 76 + j, 878, 424, gr + 12, '#11212b0b')
    for (let [x, y] of centers) haze(c, x + 6, y + 11, 86, 70, '#0b152579')
    for (let [i, t] of [
      l.power,
      st.reviewing || st.paused ? l.resume : l.hold,
      st.reviewing ? l.back : l.snap,
      l.dial,
    ].entries())
      text(c, t, centers[i][0], 652, i === 3 ? 19 : 23, s.ink, 151, 'center', 700)
    dot(c, 96, 537, 9, '#102129')
    dot(c, 96, 537, 6, st.open ? accent : '#ffb753')
    haze(c, 96, 537, 17, 17, (st.open ? accent : '#ffb753') + '73')
  })
  c.restore()
  /* 凹屏：闭合底座、唇缘与向内折返的孔壁，底部玻璃在 z=2，框口在 z=26。 */
  let outer = put(rings(60, 71, 880, 424, gr + 13, 0, 26, 8), '#26353d')
  face(26, () => {
    box(c, 69, 80, 862, 406, gr + 5, '#4b5c63', 2)
    box(c, 76, 87, 848, 392, gr, '#0a1217')
    box(c, 78, 89, 844, 388, gr, '#718288', 1.5)
  })
  let aperture = contour(80, 91, 840, 384, gr).map(([x, y]) => p(x, y, 26))
  c.save()
  path(c, aperture)
  c.clip()
  face(26, () => {
    box(c, 80, 91, 840, 384, gr, L(c, 80, 91, 98, 91, '#647379', '#33444d', '#19252d'))
    box(c, 80, 452, 840, 23, 0, L(c, 0, 452, 0, 475, '#17232e', '#42545a', '#77868a'))
  })
  let throat = contour(80, 91, 840, 384, gr)
  for (let i = 0; i < throat.length; i++) {
    let a = throat[i],
      b = throat[(i + 1) % throat.length],
      q = [p(...a, 26), p(...b, 26), p(...b, 2), p(...a, 2)]
    if (area(q) > 0) {
      let n = norm([
        [...a, 26],
        [...b, 26],
        [...b, 2],
        [...a, 2],
      ])
      poly(c, q, tint('#495963', 0.53 - 0.57 * n[1] + 0.17 * n[0]))
    }
  }
  c.restore()
  /* 三颗机械按键，按下时沿 Z 缩短行程并改变顶面反射。 */
  for (let i = 0; i < 3; i++) {
    let [x, y, z] = centers[i],
      down = o.pressed === keys[i],
      h = z - (down ? 12 : 0),
      active = [st.open, st.paused || st.reviewing, st.reviewing][i],
      col = !i || active ? s.key : s.rim
    if (i === 0) {
      put([circle(x, y, 61, 0), circle(x, y, 60, 5), circle(x, y, 56, 8)], '#11222b')
      put([circle(x, y, 50, 7), circle(x, y, 50, h - 3), circle(x, y, 46, h)], col)
    } else {
      part(x - 68, y - 48, 136, 96, 25, 0, 7, 3, '#17232a')
      part(x - 60, y - 40, 120, 80, 21, 5, h, Math.min(5, (h - 5) * 0.4), col)
    }
    face(h, () => {
      let v = L(
          c,
          x - 14,
          y - 41,
          x + 18,
          y + 42,
          down ? '#08121b66' : '#ffffff65',
          '#ffffff08',
          down ? '#ffffff33' : '#0a122635',
        ),
        ink = '#f2fffd'
      if (!i) {
        dot(c, x, y, 46, v)
        dot(c, x, y, 42, '#ffffff57', 2)
        powerIcon(c, x, y, 21, ink)
      } else {
        box(c, x - 55, y - 35, 110, 70, 16, v)
        box(c, x - 53, y - 33, 106, 66, 15, '#ffffff52', 1.7)
        if (i === 1) {
          if (active)
            poly(
              c,
              [
                [x - 12, y - 17],
                [x + 18, y],
                [x - 12, y + 17],
              ],
              ink,
            )
          else for (let k of [-1, 1]) box(c, x + k * 9 - 4, y - 16, 8, 32, 2, ink)
        } else if (active) {
          line(
            c,
            [
              [x - 16, y],
              [x + 16, y],
              [x + 16, y - 14],
            ],
            ink,
            5,
          )
          line(
            c,
            [
              [x - 3, y - 13],
              [x - 17, y],
              [x - 3, y + 13],
            ],
            ink,
            5,
          )
        } else {
          box(c, x - 21, y - 14, 42, 30, 5, ink, 4)
          dot(c, x, y + 1, 8.5, ink, 3.5)
          box(c, x - 9, y - 19, 18, 5, 2, ink)
        }
        for (let k of [-1, 1]) for (let j = -1; j < 2; j++) box(c, x + k * 39 - 3, y + j * 6, 6, 2, 1, '#00000060')
      }
    })
  }
  /* 96 棱柱滚花侧壁、同心刀纹、旋转指针。 */
  let x = 816,
    y = 584,
    h = o.pressed === 'dial' ? 56 : 68,
    theta = (views.indexOf(view) - 1) * 0.9 + o.angle
  put([circle(x, y, 71, 0), circle(x, y, 71, 6), circle(x, y, 66, 12)], '#1a252e')
  put(barrel(h), (j, i, n) =>
    j === 2
      ? tint(
          '#88979f',
          (0.56 + 0.39 * Math.max(0, -n[1]) + 0.12 * Math.cos(((i * T) / 96) * 4)) * (i % 2 ? 1.22 : 0.58),
        )
      : j === 3
        ? '#dae3e3'
        : '#697780',
  )
  face(h, () => {
    dot(c, x, y, 56, L(c, x - 46, y - 36, x + 50, y + 52, '#ffffff', '#82939a', '#e8edef', '#596b74'))
    dot(c, x, y, 50, L(c, x - 40 + o.a * 13, y - 42, x + 47, y + 40, tint(s.rim, 1.4), s.rim, tint(s.rim, 0.49)))
    dot(c, x, y, 48, R(c, x - 21 + 15 * o.a, y - 26 + 11 * o.b, 83, '#ffffff42', '#ffffff03', '#00000056'))
    for (let j = 4; j < 49; j += 3) dot(c, x, y, j, '#ebffff29', 0.8)
    let cs = Math.sin(theta),
      sn = -Math.cos(theta)
    line(
      c,
      [
        [x + cs * 28, y + sn * 28],
        [x + cs * 44, y + sn * 44],
      ],
      '#0c1c20',
      10,
    )
    line(
      c,
      [
        [x + cs * 29, y + sn * 29],
        [x + cs * 44, y + sn * 44],
      ],
      st.open ? s.lit : '#fff9e4',
      6,
    )
    dot(c, x, y, 20, '#0f1d2349')
    dot(c, x, y, 19, '#ffffff36', 1.5)
    for (let i = -1; i <= 1; i++) dot(c, x + 8 * i, y, 2.3, '#f0fffb')
  })
  return { aperture, gr }
}
/* 连续图案、计时和玻璃反射单独更新，避免每一帧重建壳体。 */
function signal(i, t, m) {
  let u = t * (i === 0 ? 1.08 : i === 1 ? 0.83 : 0.43) + 0.02 * m * Math.sin(t * 4),
    z = u - Math.floor(u),
    g = (a, w) => Math.exp(-(((z - a) / w) ** 2))
  let v =
    i === 0
      ? 0.11 * g(0.15, 0.04) -
        0.16 * g(0.29, 0.015) +
        0.95 * g(0.32, 0.014) -
        0.35 * g(0.355, 0.021) +
        0.24 * g(0.59, 0.082) -
        0.12
      : i === 1
        ? 0.99 * g(0.25, 0.113) + 0.52 * g(0.49, 0.134) - 0.42
        : 0.59 * Math.sin(u * T) + 0.13 * Math.sin(2 * u * T - 0.4)
  return clamp(v + 0.035 * Math.sin(t * 3) + m * 0.07 * Math.sin(t * 37), -0.95, 0.96)
}
function grid(c, x, y, w, h, col) {
  c.beginPath()
  for (let u = 0; u <= w; u += 22) {
    c.moveTo(x + u, y)
    c.lineTo(x + u, y + h)
  }
  for (let v = 0; v <= h; v += 19) {
    c.moveTo(x, y + v)
    c.lineTo(x + w, y + v)
  }
  draw(c, col + '17', 1)
}
function wave(c, s, i, t, m, x, y, w, h) {
  let col = s.tone[i]
  c.save()
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = L(c, x, 0, x + w, 0, col + '75', col + 'ce', col, col)
  c.lineWidth = s.id === 'crt' ? 4.4 : 3.7
  c.shadowColor = col
  c.shadowBlur = s.id === 'crt' ? 9 : 3
  c.beginPath()
  for (let j = 0; j <= w; j++) {
    let v = signal(i, t - (w - j) / 151, m),
      b = y - h * v
    if (j) c.lineTo(x + j, b)
    else c.moveTo(x + j, b)
  }
  c.stroke()
  c.restore()
  let b = y - h * signal(i, t, m)
  dot(c, x + w, b, 4.5, col)
  dot(c, x + w, b, 2, '#ffffff')
}
function display(c, p, s, pack, d, st, o, window3) {
  let { aperture, gr } = window3,
    t = st.reviewing ? st.snapshot.at : st.elapsed,
    view = turn(st.view, o.delta),
    f = d.f,
    l = s.labels,
    crt = s.id === 'crt',
    fg = crt ? '#c9ffb2' : '#edfafa',
    dim = crt ? '#92d693' : '#acc5ca',
    accent = d.m === 2 ? '#ff8265' : d.m === 1 ? '#ffca75' : s.tone[0]
  c.save()
  path(c, aperture)
  c.clip()
  plane(c, p, front, 2, () => {
    c.translate(80, 91)
    clip(c, 0, 0, 840, 384, gr)
    c.lineCap = 'round'
    box(c, 0, 0, 840, 384, 0, s.base)
    if (!st.open) {
      box(
        c,
        0,
        0,
        840,
        384,
        0,
        L(c, 40, 0, 688, 423, crt ? '#314f36' : '#2d414c', crt ? '#11291b' : '#10212c', '#060e16', '#18272c'),
      )
      haze(c, 394, 160, 366, 187, crt ? '#4e996321' : '#69c9db17')
      dot(c, 410, 125, 49, '#b3d9db43', 2)
      powerIcon(c, 410, 125, 24, '#badbdcba')
      text(c, st.read ? '已读 · 按电源重开' : l.standby, 410, 225, 36, '#ccdedf', 680, 'center', 500)
      text(c, 'S T A N D B Y', 410, 271, 19, '#98acb2', 480, 'center', 500, mono)
      text(c, '剧情模拟   /   SIMULATION', 410, 340, 22, '#b1c8ca', 610, 'center', 600)
    } else {
      haze(c, 283, 170, 505, 344, s.tone[0] + '16')
      box(c, 0, 0, 840, 66, 0, accent + '12')
      line(
        c,
        [
          [0, 66],
          [840, 66],
        ],
        accent + '79',
        1.3,
      )
      dot(c, 30, 43, 5, accent)
      text(c, f[0] || '—', 45, 44, 29, fg, 278)
      text(c, f[2] || '—', 332, 44, 26, accent, 163)
      text(
        c,
        st.reviewing ? '快照' : st.paused ? '暂停' : o.still ? '静帧' : 'SIM',
        555,
        44,
        22,
        dim,
        93,
        'center',
        700,
      )
      text(c, time(t), 785, 45, 32, fg, 171, 'right', 600, mono)
      let vals = values(d, t),
        names = ['心率', '血氧', '呼吸'],
        tags = ['ECG', 'PLS', 'RSP']
      if (view === 'waves') {
        grid(c, 26, 75, 496, 242, s.tone[0])
        for (let i = 0; i < 3; i++) {
          let y = 112 + 85 * i,
            col = s.tone[i]
          if (i)
            line(
              c,
              [
                [16, y - 42],
                [805, y - 42],
              ],
              dim + '38',
            )
          text(c, tags[i], 27, y - 26, 16, col, 59, 'left', 700, mono)
          wave(c, s, i, t, d.m, 26, y, 496, 37)
          line(
            c,
            [
              [538, y - 31],
              [538, y + 31],
            ],
            col + '45',
            2,
          )
          text(c, names[i], 551, y, 23, col, 61)
          let v = vals[i],
            size = 70
          font(c, size, 700, mono)
          while (size > 24 && c.measureText(v.slice(0, 40)).width > 171) {
            size -= 3
            font(c, size, 700, mono)
          }
          text(c, v, 788, y + 2, size, col, 171, 'right', 700, mono)
        }
      } else if (view === 'focus') {
        grid(c, 26, 75, 757, 184, s.tone[0])
        wave(c, s, 0, t, d.m, 26, 166, 757, 87)
        text(c, '01  /  ECG', 29, 93, 18, s.tone[0], 200, 'left', 700, mono)
        for (let i = 0; i < 3; i++) {
          let x = 33 + i * 253
          text(c, names[i], x, 296, 24, dim, 62)
          text(c, vals[i], x + 64, 296, 44, s.tone[i], 165, 'left', 700, mono)
        }
      } else {
        font(c, 27, 500)
        let a = wrap(
          c,
          [l.subject, l.values, l.status, l.note]
            .map((k, i) => (k ? k + '  ' : '') + (f[i] || '—'))
            .join('\n')
            .slice(0, 2600),
          750,
          7,
        )
        a.slice(0, 6).forEach((v, i) =>
          text(c, v + (i === 5 && a.length > 6 ? '…' : ''), 32, 96 + 40 * i, 27, fg, 750, 'left', 500),
        )
      }
      line(
        c,
        [
          [0, 326],
          [840, 326],
        ],
        dim + '61',
        1.2,
      )
      text(c, st.reviewing ? '事件快照' : viewNames[views.indexOf(view)], 31, 351, 21, accent, 122)
      text(c, d.free || f[3] || '—', 166, 351, 24, fg, 469, 'left', 500)
      text(c, '剧情模拟', 782, 351, 23, dim, 134, 'right', 700)
      if (d.m) {
        c.globalAlpha = 0.82
        box(c, 5, 14, 798, 362, gr, accent, 4)
        c.globalAlpha = 1
      }
    }
    /* 反射膜与深框投下的暗边 */
    c.drawImage(pack.b, 0, 0, 840, 384)
    let k = o.a * 137 + o.b * 63
    c.globalAlpha = st.open ? 0.31 : 0.88
    poly(
      c,
      [
        [-150 + k, 0],
        [413 + k, 0],
        [136 + k, 384],
        [-330 + k, 384],
      ],
      L(c, 120, 0, 240, 365, '#e2ffff47', '#dfffff10', '#dfffff00'),
    )
    poly(
      c,
      [
        [442 + k, 0],
        [475 + k, 0],
        [198 + k, 384],
        [165 + k, 384],
      ],
      '#ffffff19',
    )
    poly(
      c,
      [
        [830 + k, 0],
        [1120 + k, 0],
        [821 + k, 384],
        [531 + k, 384],
      ],
      '#ffffff0e',
    )
    c.globalAlpha = 1
    box(c, 0, 0, 840, 45, 0, L(c, 0, 0, 0, 45, '#000000cd', '#00000027', '#00000000'))
    box(c, 0, 0, 26, 384, 0, L(c, 0, 0, 26, 0, '#000000a5', '#00000000'))
    box(c, 2, 2, 836, 380, gr, '#e1ffff39', 2)
    if (crt) {
      c.beginPath()
      c.moveTo(24, 92)
      c.quadraticCurveTo(30, 34, 113 + k * 0.19, 30)
      draw(c, '#e2ffce40', 7)
    }
    c.restore()
  })
  c.restore()
}
/* 屏幕旁的热区也在三维空间中定位；除了按键，只有玻璃、提手和侧壳抓握区捕获指针。 */
const css = `:host{display:block;max-width:680px;width:100%;min-width:0;margin:auto;isolation:isolate}*{box-sizing:border-box}section{--ink:#213d40;--soft:#526566;--rule:#70848655;--focus:#de721b;color:var(--ink);font:14px/1.6 system-ui,'PingFang SC',sans-serif;overflow-wrap:anywhere;margin:auto}.dark{--ink:#eef6f3;--soft:#bfd1ce;--focus:#ffcf80;color-scheme:dark}.stream{max-width:450px}.stage{width:100%;position:relative;aspect-ratio:1140/1180;touch-action:pan-y;user-select:none;-webkit-user-select:none}.stage canvas{display:block;width:100%;height:100%;pointer-events:none}.hot,.grab{position:absolute;background:transparent;border:none;margin:0;padding:0;touch-action:none;-webkit-tap-highlight-color:transparent;cursor:grab}.hot{appearance:none;border-radius:25%;cursor:pointer;transform:translate(-50%,-50%)}.hot[data-id=power],.hot[data-id=dial]{border-radius:50%}.hot[data-id=dial]{cursor:grab}.grab{inset:0}.grab:active,.hot[data-id=dial]:active{cursor:grabbing}.hot:disabled{touch-action:pan-y;cursor:default}.hot:focus-visible,article:focus-visible{outline:3px solid var(--focus);outline-offset:2px}.msg,.warn{font-size:13px;line-height:1.55;text-align:center;margin:0 6px;color:var(--soft)}.quiet .msg,.stream .msg{font-size:12px}.warn{margin-top:6px}article{margin:10px 4% 0;border-top:1px solid var(--rule);padding:10px 6px 8px;max-height:20em;overflow:auto;scrollbar-width:thin;user-select:text;white-space:pre-wrap}h3{font-size:14px;margin:0 0 8px;font-weight:650}dl{margin:0;display:grid;grid-template-columns:minmax(3em,17%) minmax(0,1fr);gap:5px .6em}dt{color:var(--soft)}dd{margin:0;min-width:0;font-size:15px;line-height:1.75}.plain article{max-height:none;overflow:visible;margin:0;padding:12px 8px;border:0}.plain .msg,[hidden]{display:none!important}`
export function preparePlates({ skin }) {
  const tile = grain(skinOf(skin).id)
  return { tile, key: tiles.keys().next().value }
}
export function mountComponent(root, initialProps = {}) {
  const frames = initialProps.frames || globalThis
  if (initialProps.prepared) {
    const { key, tile } = initialProps.prepared
    tiles.set(key, tile)
  }
  if (!root?.appendChild) throw TypeError('需要容器')
  let host = document.createElement('div')
  root.appendChild(host)
  let shadow = host.attachShadow({ mode: 'open' })
  function add(tag, cls, parent) {
    let el = document.createElement(tag)
    el.className = cls
    parent.append(el)
    return el
  }
  add('style', '', shadow).textContent = css
  let boxEl = add('section', '', shadow),
    stage = add('div', 'stage', boxEl)
  boxEl.setAttribute('aria-label', '体征监测仪 · 剧情模拟，非医疗测量')
  stage.setAttribute('role', 'group')
  stage.setAttribute('aria-label', '实体按键与旋钮')
  let grabs = [0, 1, 2].map(() => {
    let g = add('div', 'grab', stage)
    g.dataset.id = 'orbit'
    g.setAttribute('aria-hidden', 'true')
    g.hidden = true
    return g
  })
  let buttons = keys.map((id) => {
    let b = add('button', 'hot', stage)
    b.type = 'button'
    b.dataset.id = id
    b.setAttribute('aria-describedby', 'vm-help')
    return b
  })
  let msg = add('p', 'msg', boxEl),
    article = add('article', '', boxEl),
    warn = add('p', 'warn', boxEl)
  msg.id = 'vm-help'
  msg.setAttribute('role', 'status')
  warn.setAttribute('role', 'status')
  article.tabIndex = 0
  article.setAttribute('aria-label', '可复制的剧情原文')
  let props = {},
    s,
    d,
    st,
    dead = false,
    plain = false,
    visible = false,
    inView = false,
    mounted = false,
    failed = false,
    pack = null,
    canvas = null,
    layer = null,
    cache = '',
    window3 = null,
    images = {},
    dirty = true,
    errors = [],
    rev = 0,
    loadStarted = false,
    raf = 0,
    last = null,
    painted = 0,
    drag = null,
    io,
    ro,
    listeners = [],
    suppress = null,
    level = 1.5,
    spring = null
  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)'),
    still = () => !!props.reducedMotion || !!mq?.matches,
    quiet = () => props.mode === 'quiet'
  let o = { a: 0, b: 0, delta: 0, angle: 0, pressed: '', still: false }
  function on(el, type, fn, options) {
    el.addEventListener(type, fn, options)
    listeners.push(() => el.removeEventListener(type, fn, options))
  }
  function label() {
    let opened = st.open,
      names = [
        opened ? '关机' : st.read ? '已读，重新开机' : '开机',
        st.paused || st.reviewing ? '恢复演示' : '暂停演示',
        st.reviewing ? '退出事件快照' : '抓取并查看事件快照',
        '按下或拖动旋钮切换视图，方向键前后切换',
      ]
    buttons.forEach((btn, i) => {
      btn.disabled = plain || failed || (!opened && i !== 0)
      btn.setAttribute('aria-label', names[i])
      if (i < 3) btn.setAttribute('aria-pressed', String([opened, st.paused || st.reviewing, st.reviewing][i]))
    })
    let role = st.reviewing
      ? '事件快照 ' + time(st.snapshot.at)
      : st.paused
        ? '已暂停'
        : still()
          ? '静态演示'
          : '演示中'
    msg.textContent =
      '剧情模拟 · ' +
      (opened
        ? role + ' · ' + viewNames[views.indexOf(st.view)] + (quiet() ? '' : ' · 按或拖旋钮切换')
        : st.read
          ? '已读 · 按电源重开'
          : s.labels.standby || '按电源开机')
    article.hidden = !(plain || failed || opened)
    warn.hidden = !errors.length
    warn.textContent = errors.join('；')
    boxEl.dataset.phase = plain
      ? 'plain'
      : still()
        ? 'reduced'
        : drag
          ? 'operating'
          : st.open
            ? 'complete'
            : st.read
              ? 'read'
              : 'initial'
  }
  function transcript() {
    article.replaceChildren()
    let l = s.labels
    add('h3', '', article).textContent =
      '剧情模拟 · 非医疗测量' + (st.reviewing ? '  /  事件快照 ' + time(st.snapshot.at) : '')
    let dl = add('dl', '', article)
    for (let [i, k] of ['subject', 'values', 'status', 'note'].entries()) {
      add('dt', '', dl).textContent = l[k]
      add('dd', '', dl).textContent = d.f[i] || '—'
    }
    if (st.reviewing && d.rows.some((a) => a.length > 1)) {
      add('dt', '', dl).textContent = '定格'
      add('dd', '', dl).textContent = values(d, st.snapshot.at)
        .map((v, i) => ['心率', '血氧', '呼吸'][i] + '=' + v)
        .join('；')
    }
    article.scrollTop = 0
  }
  function stop() {
    if (raf) frames.cancelAnimationFrame(raf)
    raf = 0
    last = null
    painted = 0
    spring = null
  }
  function free() {
    pack?.destroy()
    pack = null
    drop(layer)
    layer = null
    if (canvas) {
      drop(canvas)
      canvas.remove()
      canvas = null
    }
    cache = ''
    dirty = true
    for (let g of grabs) g.hidden = true
  }
  function release(keep = false) {
    let p = drag
    drag = null
    if (p && p.btn.hasPointerCapture?.(p.id)) p.btn.releasePointerCapture(p.id)
    Object.assign(o, { pressed: '', angle: 0, delta: 0 })
    if (!keep) {
      o.a = o.b = 0
      spring = null
    }
  }
  function fail(e) {
    stop()
    release()
    free()
    failed = true
    errors.push('绘制不可用，已保留原文：' + String(e?.message || e))
    stage.hidden = true
    label()
  }
  function load() {
    if (loadStarted) return
    loadStarted = true
    let token = rev
    for (let key of ['body', 'screen', 'emblem']) {
      let x = props.textures?.[key]
      if (x == null || x === '') continue
      decode(x)
        .then((v) => {
          if (dead || token !== rev) return
          images[key] = v
          dirty = true
          paint()
        })
        .catch(() => {
          if (dead || token !== rev) return
          errors.push(key + ' 图像不可用，已回退')
          label()
        })
    }
  }
  function locate(p) {
    let polygons = [
      window3.aperture,
      [
        [1000, 70, -29],
        [1000, 70, -274],
        [1000, 632, -274],
        [1000, 632, -29],
      ].map((q) => p(...q)),
      [
        [220, -164, -191],
        [780, -164, -191],
        [780, -98, -107],
        [220, -98, -107],
      ].map((q) => p(...q)),
    ]
    grabs.forEach((g, i) => {
      g.style.clipPath =
        'polygon(' + polygons[i].map(([x, y]) => `${(x * 100) / W}% ${(y * 100) / H}%`).join(',') + ')'
      g.hidden = false
    })
    buttons.forEach((btn, i) => {
      let [u, v] = p(...centers[i]),
        w = i === 3 ? 184 : 142,
        h = i === 3 ? 182 : 145
      btn.style.cssText = `left:${(u * 100) / W}%;top:${(v * 100) / H}%;width:${(w * 100) / W}%;height:${(h * 100) / H}%`
    })
  }
  function paint() {
    if (dead || plain || failed || !visible || !canvas || !canvas.width) return
    try {
      if (!pack || dirty) {
        pack?.destroy()
        pack = null
        try {
          pack = build(s, images, level)
        } catch (e) {
          if (!Object.keys(images).length) throw e
          images = {}
          errors.push('已回退程序材质')
          label()
          pack = build(s, images, level)
        }
        dirty = false
        cache = ''
      }
      o.still = still()
      let w = canvas.width,
        h = canvas.height,
        p = camera(o.a, o.b),
        sign = [w, h, st.open, st.paused, st.reviewing, st.view, d.m, o.a, o.b, o.pressed, o.delta, o.angle].join(
          '/',
        )
      if (cache !== sign) {
        let c = ctx(layer)
        c.setTransform(w / W, 0, 0, h / H, 0, 0)
        c.clearRect(0, 0, W, H)
        let bounds = [W, H, 0, 0]
        window3 = frame(c, p, s, pack, d, st, o, ([x, y]) => {
          bounds[0] = Math.min(x, bounds[0])
          bounds[1] = Math.min(y, bounds[1])
          bounds[2] = Math.max(x, bounds[2])
          bounds[3] = Math.max(y, bounds[3])
        })
        canvas.dataset.bounds = bounds.join(',')
        canvas.dataset.pose = o.a + ',' + o.b
        locate(p)
        cache = sign
      }
      let c = ctx(canvas)
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, w, h)
      c.drawImage(layer, 0, 0)
      c.setTransform(w / W, 0, 0, h / H, 0, 0)
      display(c, p, s, pack, d, st, o, window3)
    } catch (e) {
      fail(e)
    }
  }
  function active() {
    return !dead && !failed && visible && !plain && canvas && !st.paused && !st.reviewing && !still()
  }
  function request() {
    if (active() && (st.open || spring) && !raf) raf = frames.requestAnimationFrame(tick)
  }
  function tick(now) {
    raf = 0
    if (!active()) {
      last = null
      return
    }
    if (st.open && last !== null) st.elapsed += clamp((now - last) / 1000, 0, 0.12)
    last = now
    let returning = !!spring
    if (spring) {
      let t = clamp((now - spring.start) / 460, 0, 1),
        k = Math.exp(-5.6 * t) * Math.cos(8.1 * t)
      o.a = spring.a * k
      o.b = spring.b * k
      if (t >= 1) {
        spring = null
        o.a = o.b = 0
      }
    }
    if (returning || now - painted >= (quiet() ? 80 : props.mode === 'stream' ? 48 : 31)) {
      painted = now
      paint()
    }
    request()
  }
  function sync() {
    if (dead || plain || !visible || failed) return
    try {
      let w = stage.getBoundingClientRect().width
      if (!(w > 0)) {
        stop()
        return
      }
      let cw = Math.max(1, Math.round(Math.min(680, w) * clamp(window.devicePixelRatio || 1, 1, 2))),
        ch = Math.round((cw * H) / W),
        scale = cw > 1270 ? 1.75 : 1.25
      if (level !== scale) {
        level = scale
        dirty = true
      }
      if (!canvas) {
        canvas = sheet(cw, ch)
        canvas.setAttribute('aria-hidden', 'true')
        stage.prepend(canvas)
        layer = sheet(cw, ch)
      }
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = layer.width = cw
        canvas.height = layer.height = ch
        cache = ''
      }
      load()
      paint()
      if (active()) request()
      else stop()
    } catch (e) {
      fail(e)
    }
  }
  function commit(id, step = 1) {
    if (dead || failed || plain) return
    let next = change(st, id, step)
    if (next === st || (id === 'dial' && next.view === st.view)) {
      paint()
      return
    }
    let reading = st.reviewing !== next.reviewing
    stop()
    release()
    st = next
    props.state = normalize(st)
    if (reading) transcript()
    label()
    paint()
    request()
    if (typeof props.onStateChange === 'function') props.onStateChange(normalize(st))
  }
  function cancel() {
    release()
    label()
    paint()
  }
  function begin(e) {
    let btn = e.currentTarget
    if (dead || plain || failed || drag || btn.disabled || e.button !== 0 || e.isPrimary === false) return
    let r = stage.getBoundingClientRect()
    if (!r.width) return
    suppress = null
    spring = null
    drag = {
      btn,
      id: e.pointerId,
      key: btn.dataset.id,
      x: e.clientX,
      y: e.clientY,
      k: W / r.width,
      max: 0,
      a: o.a,
      b: o.b,
    }
    if (e.isTrusted && btn.setPointerCapture) {
      try {
        btn.setPointerCapture(e.pointerId)
      } catch (_) {
        drag = null
        return
      }
    }
    if (e.cancelable) e.preventDefault()
    if (drag.key !== 'orbit') btn.focus({ preventScroll: true })
    else buttons[0].focus({ preventScroll: true })
    o.pressed = drag.key
    label()
    paint()
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return
    if (e.cancelable) e.preventDefault()
    let dx = (e.clientX - drag.x) * drag.k,
      dy = (e.clientY - drag.y) * drag.k
    drag.max = Math.max(drag.max, Math.hypot(dx, dy))
    if (drag.key === 'dial') {
      o.delta = Math.round((dx - dy) / 90)
      o.angle = still() ? 0 : ((dx - dy) / 90 - o.delta) * 0.9
    } else if (drag.key === 'orbit') {
      o.a = clamp(drag.a - dx / 227, -1, 1)
      o.b = clamp(drag.b + dy / 182, -1, 1)
    }
    paint()
  }
  function end(e) {
    if (!drag || e.pointerId !== drag.id) return
    move(e)
    let p = drag
    if (!p) return
    let step = o.delta,
      r = p.btn.getBoundingClientRect(),
      inside =
        e.clientX >= r.left - 6 && e.clientX <= r.right + 6 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6
    if (p.key === 'orbit') {
      release(true)
      if (active() && !quiet() && (o.a || o.b)) {
        spring = { a: o.a, b: o.b, start: performance.now() }
        request()
      } else {
        o.a = o.b = 0
        paint()
      }
      label()
      return
    }
    release()
    label()
    suppress = { btn: p.btn, at: performance.now() }
    if (p.key === 'dial') {
      if (p.max < 12) step = 1
      if (step % 3) commit('dial', step)
      else paint()
    } else if (inside) commit(p.key)
    else paint()
  }
  for (let btn of [...buttons, ...grabs]) {
    on(btn, 'pointerdown', begin)
    on(btn, 'pointermove', move)
    on(btn, 'pointerup', end)
    for (let name of ['pointercancel', 'lostpointercapture'])
      on(btn, name, (e) => {
        if (drag && e.pointerId === drag.id) cancel()
      })
    if (btn.dataset.id !== 'orbit')
      on(btn, 'click', (e) => {
        if (e.detail && suppress?.btn === btn && performance.now() - suppress.at < 750) {
          suppress = null
          return
        }
        if (!drag) commit(btn.dataset.id)
      })
  }
  /* 原生按钮处理 Enter、Space；方向键和 Esc 仅在装置内有效。 */
  on(stage, 'keydown', (e) => {
    if (plain || failed || e.altKey || e.metaKey || e.ctrlKey || e.repeat) return
    if (e.key === 'Escape') {
      if (drag || spring) {
        cancel()
        return
      }
      if (st.open) {
        commit(st.reviewing ? 'snap' : 'power')
        if (!st.open) buttons[0].focus({ preventScroll: true })
      }
    } else if (st.open && !drag && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      commit('dial', e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1)
    } else if ((e.key === ' ' || e.key === 'Enter') && e.target.dataset.id) {
      o.pressed = e.target.dataset.id
      paint()
    }
  })
  on(stage, 'keyup', () => {
    if (!drag && o.pressed) {
      o.pressed = ''
      paint()
    }
  })
  on(stage, 'focusout', () => {
    if (!drag && o.pressed) {
      o.pressed = ''
      paint()
    }
  })
  function visibility() {
    if (dead) return
    let v = inView && !document.hidden
    if (visible === v) return
    visible = v
    if (!v) {
      stop()
      release()
      label()
    } else sync()
  }
  function probe() {
    let r = host.getBoundingClientRect()
    inView =
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.top < window.innerHeight &&
      r.right > 0 &&
      r.left < window.innerWidth
    visibility()
  }
  on(document, 'visibilitychange', visibility)
  if (mq?.addEventListener)
    on(mq, 'change', () => {
      stop()
      release()
      label()
      sync()
    })
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((es) => {
      if (dead) return
      inView = es[es.length - 1].isIntersecting
      visibility()
    })
    io.observe(host)
  } else on(window, 'scroll', probe, { passive: true, capture: true })
  if ('ResizeObserver' in window) {
    let prev = -1
    ro = new ResizeObserver((es) => {
      if (dead) return
      let w = es[0].contentRect.width
      if (w !== prev) {
        prev = w
        if (!io) probe()
        sync()
      }
    })
    ro.observe(stage)
  } else
    on(window, 'resize', () => {
      probe()
      sync()
    })
  function update(next = {}) {
    if (dead) return
    let first = !mounted,
      oldPlain = plain,
      before = s,
      oldFields = d?.f
    mounted = true
    props = { ...props, ...next }
    let f = fields(props.fields),
      different = !oldFields || f.some((v, i) => v !== oldFields[i])
    s = skinOf(props.skin)
    if (different) d = content(f)
    plain = !!props.plain
    let replace = first || different || own(next, 'state')
    if (different && !own(next, 'state')) props.state = {}
    if (replace) st = normalize(props.state)
    stop()
    release()
    if (failed) {
      failed = false
      errors = []
    }
    if (first || oldPlain !== plain || own(next, 'textures')) {
      rev++
      images = {}
      loadStarted = false
      dirty = true
      errors = []
    }
    dirty = dirty || !before || JSON.stringify(before) !== JSON.stringify(s)
    boxEl.className =
      (props.dark ? 'dark ' : '') +
      (plain ? 'plain' : props.mode === 'quiet' ? 'quiet' : props.mode === 'stream' ? 'stream' : 'book')
    stage.hidden = plain
    if (replace || oldPlain !== plain || own(next, 'skin')) transcript()
    label()
    if (plain) {
      free()
      return
    }
    if (visible) sync()
    else if (first || oldPlain !== plain || !io) probe()
  }
  function dispose() {
    if (dead) return
    dead = true
    rev++
    stop()
    release()
    io?.disconnect()
    ro?.disconnect()
    listeners.splice(0).forEach((fn) => fn())
    free()
    host.remove()
    images = {}
    props = {}
    s = d = st = null
  }
  update(initialProps)
  return { update, dispose }
}
